//! Multi-core Rust Catalog Indexer & Auditor for Piano Waterfall's 10,521+ offline scores.
//!
//! Usage:
//!   catalog-indexer --catalog apps/web/public/catalog/public-domain-catalog.json \
//!                   --scores  apps/web/public/scores [--update]

use midly::{MetaMessage, MidiMessage, Smf, Timing, TrackEventKind};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Instant;

// Krumhansl–Schmuckler key profiles (C = index 0 .. B = index 11)
const MAJOR_PROFILE: [f64; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const MINOR_PROFILE: [f64; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

const MAJOR_KEY_NAMES: [&str; 12] = [
    "C Major",
    "Db Major",
    "D Major",
    "Eb Major",
    "E Major",
    "F Major",
    "F# Major",
    "G Major",
    "Ab Major",
    "A Major",
    "Bb Major",
    "B Major",
];

const MINOR_KEY_NAMES: [&str; 12] = [
    "C Minor",
    "C# Minor",
    "D Minor",
    "Eb Minor",
    "E Minor",
    "F Minor",
    "F# Minor",
    "G Minor",
    "G# Minor",
    "A Minor",
    "Bb Minor",
    "B Minor",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CatalogEntry {
    id: String,
    t: String,
    c: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    s: Option<String>,
    e: String,
    d: String,
    g: String,
    gn: u8,
    k: String,
    f: String,
    u: String,
    b: u8,
    gr: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    dur: Option<u32>,
}

#[derive(Debug)]
struct ScoreAnalysis {
    detected_key: Option<&'static str>,
    duration_sec: Option<u32>,
    note_count: usize,
    file_ok: bool,
}

fn pearson_corr(hist: &[f64; 12], profile: &[f64; 12], shift: usize) -> f64 {
    let mean_h = hist.iter().sum::<f64>() / 12.0;
    let mean_p = profile.iter().sum::<f64>() / 12.0;
    let mut num = 0.0;
    let mut den_h = 0.0;
    let mut den_p = 0.0;
    for i in 0..12 {
        let dh = hist[(i + shift) % 12] - mean_h;
        let dp = profile[i] - mean_p;
        num += dh * dp;
        den_h += dh * dh;
        den_p += dp * dp;
    }
    let denom = (den_h * den_p).sqrt();
    if denom <= 1e-12 {
        -1.0
    } else {
        num / denom
    }
}

pub fn detect_key_from_histogram(hist: &[f64; 12]) -> Option<&'static str> {
    let total: f64 = hist.iter().sum();
    if total < 4.0 {
        return None;
    }
    let mut best_corr = f64::NEG_INFINITY;
    let mut best_name = MAJOR_KEY_NAMES[0];
    for tonic in 0..12 {
        let c_maj = pearson_corr(hist, &MAJOR_PROFILE, tonic);
        if c_maj > best_corr {
            best_corr = c_maj;
            best_name = MAJOR_KEY_NAMES[tonic];
        }
        let c_min = pearson_corr(hist, &MINOR_PROFILE, tonic);
        if c_min > best_corr {
            best_corr = c_min;
            best_name = MINOR_KEY_NAMES[tonic];
        }
    }
    Some(best_name)
}

fn analyze_midi_bytes(bytes: &[u8]) -> ScoreAnalysis {
    let smf = match Smf::parse(bytes) {
        Ok(s) => s,
        Err(_) => {
            return ScoreAnalysis {
                detected_key: None,
                duration_sec: None,
                note_count: 0,
                file_ok: false,
            }
        }
    };

    let tpq = match smf.header.timing {
        Timing::Metrical(t) => t.as_int() as f64,
        Timing::Timecode(fps, sub) => (fps.as_f32() * (sub as f32)) as f64,
    };

    let mut tempo_events: Vec<(u64, u32)> = vec![(0, 500_000)]; // default 120 BPM
    let mut hist = [0.0f64; 12];
    let mut note_count = 0usize;
    let mut max_tick = 0u64;

    for track in &smf.tracks {
        let mut tick = 0u64;
        for ev in track {
            tick += ev.delta.as_int() as u64;
            if tick > max_tick {
                max_tick = tick;
            }
            match ev.kind {
                TrackEventKind::Meta(MetaMessage::Tempo(t)) => {
                    tempo_events.push((tick, t.as_int()));
                }
                TrackEventKind::Midi { channel, message } => {
                    if channel.as_int() == 9 {
                        continue; // skip GM percussion
                    }
                    if let MidiMessage::NoteOn { key, vel } = message {
                        if vel.as_int() > 0 {
                            let midi = key.as_int() as usize;
                            hist[midi % 12] += 1.0;
                            note_count += 1;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    tempo_events.sort_by_key(|&(t, _)| t);
    let mut sec = 0.0f64;
    let mut prev_tick = 0u64;
    let mut cur_us_per_q = 500_000.0f64;
    for (t, us) in tempo_events {
        if t > prev_tick && t <= max_tick {
            sec += ((t - prev_tick) as f64 / tpq.max(1.0)) * (cur_us_per_q / 1_000_000.0);
            prev_tick = t;
        }
        cur_us_per_q = us as f64;
    }
    if max_tick > prev_tick {
        sec += ((max_tick - prev_tick) as f64 / tpq.max(1.0)) * (cur_us_per_q / 1_000_000.0);
    }

    ScoreAnalysis {
        detected_key: detect_key_from_histogram(&hist),
        duration_sec: if sec >= 1.0 {
            Some(sec.round() as u32)
        } else {
            None
        },
        note_count,
        file_ok: note_count > 0,
    }
}

fn step_to_pc(step: u8) -> Option<i32> {
    match step {
        b'C' | b'c' => Some(0),
        b'D' | b'd' => Some(2),
        b'E' | b'e' => Some(4),
        b'F' | b'f' => Some(5),
        b'G' | b'g' => Some(7),
        b'A' | b'a' => Some(9),
        b'B' | b'b' => Some(11),
        _ => None,
    }
}

fn analyze_mxl_bytes(bytes: &[u8]) -> ScoreAnalysis {
    let reader = std::io::Cursor::new(bytes);
    let mut archive = match zip::ZipArchive::new(reader) {
        Ok(a) => a,
        Err(_) => {
            return ScoreAnalysis {
                detected_key: None,
                duration_sec: None,
                note_count: 0,
                file_ok: false,
            }
        }
    };

    let mut xml = String::new();
    for i in 0..archive.len() {
        if let Ok(mut f) = archive.by_index(i) {
            let name = f.name().to_lowercase();
            if (name.ends_with(".xml") || name.ends_with(".musicxml"))
                && !name.contains("meta-inf")
                && !name.contains("container")
            {
                let _ = f.read_to_string(&mut xml);
                break;
            }
        }
    }

    if xml.is_empty() {
        return ScoreAnalysis {
            detected_key: None,
            duration_sec: None,
            note_count: 0,
            file_ok: false,
        };
    }

    // Ultra-fast pitch scanner over <pitch>...<step>X</step>[<alter>Y</alter>]...</pitch>
    let mut hist = [0.0f64; 12];
    let mut note_count = 0usize;
    let mut slice = xml.as_str();
    while let Some(start) = slice.find("<pitch>") {
        let rest = &slice[start + 7..];
        let end = match rest.find("</pitch>") {
            Some(e) => e,
            None => break,
        };
        let block = &rest[..end];
        if let Some(s_pos) = block.find("<step>") {
            let s_rest = &block[s_pos + 6..];
            if let Some(ch) = s_rest.as_bytes().first().copied() {
                if let Some(mut pc) = step_to_pc(ch) {
                    if let Some(a_pos) = block.find("<alter>") {
                        let a_rest = &block[a_pos + 7..];
                        if let Some(a_end) = a_rest.find('<') {
                            if let Ok(alt) = a_rest[..a_end].trim().parse::<f32>() {
                                pc = (pc + alt.round() as i32).rem_euclid(12);
                            }
                        }
                    }
                    hist[pc as usize] += 1.0;
                    note_count += 1;
                }
            }
        }
        slice = &rest[end + 8..];
    }

    ScoreAnalysis {
        detected_key: detect_key_from_histogram(&hist),
        duration_sec: None,
        note_count,
        file_ok: note_count > 0,
    }
}

fn analyze_score_file(path: &Path, fmt: &str) -> ScoreAnalysis {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => {
            return ScoreAnalysis {
                detected_key: None,
                duration_sec: None,
                note_count: 0,
                file_ok: false,
            }
        }
    };
    if fmt.eq_ignore_ascii_case("mid") {
        analyze_midi_bytes(&bytes)
    } else {
        analyze_mxl_bytes(&bytes)
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut catalog_path = PathBuf::from("apps/web/public/catalog/public-domain-catalog.json");
    let mut scores_dir = PathBuf::from("apps/web/public/scores");
    let mut update_file = false;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--catalog" if i + 1 < args.len() => {
                catalog_path = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            "--scores" if i + 1 < args.len() => {
                scores_dir = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            "--update" => {
                update_file = true;
                i += 1;
            }
            _ => i += 1,
        }
    }

    let t0 = Instant::now();
    let raw = fs::read_to_string(&catalog_path)
        .unwrap_or_else(|e| panic!("Failed to read {}: {}", catalog_path.display(), e));
    let mut entries: Vec<CatalogEntry> =
        serde_json::from_str(&raw).expect("Failed to parse catalog JSON");
    let total = entries.len();

    let analyses: Vec<ScoreAnalysis> = entries
        .par_iter()
        .map(|entry| {
            let file_name = Path::new(&entry.u)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy();
            let full_path = scores_dir.join(file_name.as_ref());
            analyze_score_file(&full_path, &entry.f)
        })
        .collect();

    let elapsed = t0.elapsed().as_secs_f64();
    let mut ok_count = 0usize;
    let mut bad_count = 0usize;
    let mut total_notes = 0usize;
    let mut updated_keys = 0usize;
    let mut key_dist: HashMap<&str, usize> = HashMap::new();

    for (entry, res) in entries.iter_mut().zip(analyses.iter()) {
        total_notes += res.note_count;
        if res.file_ok {
            ok_count += 1;
        } else {
            bad_count += 1;
        }
        if let Some(k) = res.detected_key {
            *key_dist.entry(k).or_insert(0) += 1;
            if update_file && entry.k != k {
                entry.k = k.to_string();
                updated_keys += 1;
            }
        }
        if update_file && entry.dur.is_none() {
            if let Some(d) = res.duration_sec {
                entry.dur = Some(d);
            }
        }
    }

    if update_file && updated_keys > 0 {
        let out_json = serde_json::to_string(&entries).expect("Failed to serialize catalog JSON");
        fs::write(&catalog_path, out_json).expect("Failed to write updated catalog JSON");
    }

    let rate = (total as f64) / elapsed.max(0.001);
    println!("=== Piano Waterfall Rust Multi-Core Catalog Indexer ===");
    println!(
        "Scanned {} scores across {} CPU threads in {:.2}s ({:.0} scores/sec)",
        total,
        rayon::current_num_threads(),
        elapsed,
        rate
    );
    println!(
        "Valid scores: {} | Unreadable/empty: {} | Total notes analyzed: {}",
        ok_count, bad_count, total_notes
    );
    if update_file {
        println!("Updated key signatures in catalog JSON: {}", updated_keys);
    }

    let mut top_keys: Vec<(&&str, &usize)> = key_dist.iter().collect();
    top_keys.sort_by(|a, b| b.1.cmp(a.1));
    println!("Top 6 detected keys:");
    for (k, cnt) in top_keys.iter().take(6) {
        println!("  {:10} : {}", k, cnt);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_d_major_from_pitch_histogram() {
        // D Major scale: D(2), E(4), F#(6), G(7), A(9), B(11), C#(1)
        let mut h = [0.0; 12];
        h[2] = 20.0;
        h[6] = 15.0;
        h[9] = 18.0;
        h[4] = 8.0;
        h[7] = 8.0;
        h[11] = 8.0;
        h[1] = 6.0;
        assert_eq!(detect_key_from_histogram(&h), Some("D Major"));
    }
}
