//! High-speed Rust/WebAssembly grayscale raster OMR core for Piano Waterfall.
//! Matches `detectStavesFromGrayscale` and `extractNotesFromGrayscalePage` in
//! `apps/web/src/core/parsers/pdfOfflineOmr.ts` with zero external dependencies.

use std::cell::RefCell;

const MAJOR_SCALE_OFFSETS: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];

#[derive(Clone, Debug)]
pub struct DetectedStaff {
    pub lines_y: [usize; 5],
    pub spacing: f32,
    pub top_y: usize,
    pub bottom_y: usize,
    pub is_bass: bool, // false = treble/right, true = bass/left
}

#[derive(Clone, Debug)]
pub struct RawDetectedNote {
    pub system_idx: usize,
    pub x: f32,
    pub midi: u8,
    pub is_left: bool,
    pub duration_beats: f32,
    pub system_spacing: f32,
}

thread_local! {
    static RESULT_BUF: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

fn clamp_midi(midi: i32) -> u8 {
    midi.clamp(21, 108) as u8
}

pub fn diatonic_step_to_midi(is_bass: bool, steps_from_bottom_line: i32) -> u8 {
    let base_diatonic = if is_bass { 18 } else { 30 }; // G2 = 18, E4 = 30
    let diatonic = base_diatonic + steps_from_bottom_line;
    let octave = diatonic.div_euclid(7);
    let degree = diatonic.rem_euclid(7) as usize;
    let midi = (octave + 1) * 12 + MAJOR_SCALE_OFFSETS[degree];
    clamp_midi(midi)
}

pub fn estimate_background_brightness(gray: &[u8]) -> u8 {
    let mut hist = [0u32; 256];
    let mut total: u32 = 0;
    let mut i = 0;
    while i < gray.len() {
        hist[gray[i] as usize] += 1;
        total += 1;
        i += 16;
    }
    let target = (total as f64 * 0.85).floor() as u32;
    let mut acc: u32 = 0;
    for (v, &cnt) in hist.iter().enumerate() {
        acc += cnt;
        if acc >= target {
            return (v as u8).max(180);
        }
    }
    245
}

pub fn detect_staves(gray: &[u8], width: usize, height: usize) -> Vec<DetectedStaff> {
    if width == 0 || height == 0 || gray.len() < width * height {
        return Vec::new();
    }
    let bg = estimate_background_brightness(gray) as i32;
    let staff_threshold = (bg - 32).max(140) as u8;

    let mut row_dark_counts = vec![0usize; height];
    for y in 0..height {
        let row = &gray[y * width..(y + 1) * width];
        let mut count = 0usize;
        for &px in row {
            if px < staff_threshold {
                count += 1;
            }
        }
        row_dark_counts[y] = count;
    }

    let min_line_pixels = ((width as f64) * 0.22).floor() as usize;
    let mut candidate_rows: Vec<usize> = Vec::new();
    let mut y = 0usize;
    while y < height {
        if row_dark_counts[y] >= min_line_pixels {
            let mut best_y = y;
            let mut best_count = row_dark_counts[y];
            let mut end_y = y;
            while end_y + 1 < height && row_dark_counts[end_y + 1] >= min_line_pixels {
                end_y += 1;
                if row_dark_counts[end_y] > best_count {
                    best_count = row_dark_counts[end_y];
                    best_y = end_y;
                }
            }
            if end_y - y <= 6 {
                candidate_rows.push(best_y);
            }
            y = end_y + 1;
        } else {
            y += 1;
        }
    }

    let mut raw_staves: Vec<([usize; 5], f32)> = Vec::new();
    let mut idx = 0usize;
    while idx + 4 < candidate_rows.len() {
        let g = [
            candidate_rows[idx],
            candidate_rows[idx + 1],
            candidate_rows[idx + 2],
            candidate_rows[idx + 3],
            candidate_rows[idx + 4],
        ];
        let diffs = [
            (g[1] - g[0]) as f32,
            (g[2] - g[1]) as f32,
            (g[3] - g[2]) as f32,
            (g[4] - g[3]) as f32,
        ];
        let avg = (diffs[0] + diffs[1] + diffs[2] + diffs[3]) * 0.25;
        let tol = (avg * 0.28).max(2.5);
        let valid = (4.0..=42.0).contains(&avg) && diffs.iter().all(|&d| (d - avg).abs() <= tol);
        if valid {
            raw_staves.push((g, avg));
            idx += 5;
        } else {
            idx += 1;
        }
    }

    let mut staves = Vec::with_capacity(raw_staves.len());
    let mut s_idx = 0usize;
    while s_idx < raw_staves.len() {
        let (cur_lines, cur_sp) = raw_staves[s_idx];
        let cur_h = (cur_lines[4] - cur_lines[0]) as f32;
        let is_pair = if s_idx + 1 < raw_staves.len() {
            let (next_lines, _) = raw_staves[s_idx + 1];
            next_lines[0] > cur_lines[4] && ((next_lines[0] - cur_lines[4]) as f32) < cur_h * 3.0
        } else {
            false
        };

        if is_pair {
            let (next_lines, next_sp) = raw_staves[s_idx + 1];
            staves.push(DetectedStaff {
                lines_y: cur_lines,
                spacing: cur_sp,
                top_y: cur_lines[0],
                bottom_y: cur_lines[4],
                is_bass: false,
            });
            staves.push(DetectedStaff {
                lines_y: next_lines,
                spacing: next_sp,
                top_y: next_lines[0],
                bottom_y: next_lines[4],
                is_bass: true,
            });
            s_idx += 2;
        } else {
            staves.push(DetectedStaff {
                lines_y: cur_lines,
                spacing: cur_sp,
                top_y: cur_lines[0],
                bottom_y: cur_lines[4],
                is_bass: false,
            });
            s_idx += 1;
        }
    }

    staves
}

pub fn extract_raw_noteheads(gray: &[u8], width: usize, height: usize) -> Vec<RawDetectedNote> {
    let staves = detect_staves(gray, width, height);
    if staves.is_empty() {
        return Vec::new();
    }

    let bg = estimate_background_brightness(gray) as i32;
    let note_threshold = (bg - 65).max(120) as u8;

    // Group into grand-staff systems
    let mut systems: Vec<Vec<usize>> = Vec::new();
    let mut i = 0usize;
    while i < staves.len() {
        if !staves[i].is_bass && i + 1 < staves.len() && staves[i + 1].is_bass {
            systems.push(vec![i, i + 1]);
            i += 2;
        } else {
            systems.push(vec![i]);
            i += 1;
        }
    }

    let mut out = Vec::new();
    let mut row_is_staff = vec![false; height];

    for (sys_idx, sys_staff_indices) in systems.iter().enumerate() {
        let sys_spacing = staves[sys_staff_indices[0]].spacing;

        for &st_idx in sys_staff_indices {
            let staff = &staves[st_idx];
            let sp = staff.spacing;
            let head_w = (sp * 1.15).round().max(5.0) as usize;
            let head_h = (sp * 0.9).round().max(4.0) as usize;
            if head_w >= width || head_h >= height {
                continue;
            }

            let scan_top = ((staff.top_y as f32) - sp * 3.5).floor().max(0.0) as usize;
            let scan_bot = ((staff.bottom_y as f32) + sp * 3.5)
                .ceil()
                .min((height - head_h) as f32) as usize;
            if scan_bot < head_h || scan_top > scan_bot - head_h {
                continue;
            }
            let scan_left = ((width as f32) * 0.1).floor() as usize;
            let scan_right = ((width as f32) * 0.97).floor() as usize;
            if scan_right < head_w || scan_left > scan_right - head_w {
                continue;
            }

            // Precompute staff-line row mask once per staff (eliminates inner loop branch!)
            row_is_staff.fill(false);
            for &ly in &staff.lines_y {
                let lo = ly.saturating_sub(1);
                let hi = (ly + 1).min(height - 1);
                for row_flag in &mut row_is_staff[lo..=hi] {
                    *row_flag = true;
                }
            }

            let step_x = (head_w / 3).max(2);
            let step_y = (head_h / 3).max(1);
            let min_col_hits = ((head_w as f32) * 0.65).ceil() as usize;
            let mut candidates: Vec<(f32, f32, f32, bool)> = Vec::new();

            let mut y = scan_top;
            while y <= scan_bot - head_h {
                let mut x = scan_left;
                while x <= scan_right - head_w {
                    let mut total_dark = 0u32;
                    let mut total_checked = 0u32;
                    let mut border_dark = 0u32;
                    let mut border_checked = 0u32;
                    let mut center_dark = 0u32;
                    let mut center_checked = 0u32;
                    let mut col_hits = 0usize;

                    for dx in 0..head_w {
                        let mut col_has_dark = false;
                        let is_border_x = dx <= 1 || dx + 2 >= head_w;
                        for dy in 0..head_h {
                            let py = y + dy;
                            if row_is_staff[py] {
                                continue;
                            }
                            let is_dark = gray[py * width + x + dx] < note_threshold;
                            total_checked += 1;
                            if is_dark {
                                total_dark += 1;
                                col_has_dark = true;
                            }
                            if is_border_x || dy == 0 || dy + 1 == head_h {
                                border_checked += 1;
                                if is_dark {
                                    border_dark += 1;
                                }
                            } else {
                                center_checked += 1;
                                if is_dark {
                                    center_dark += 1;
                                }
                            }
                        }
                        if col_has_dark {
                            col_hits += 1;
                        }
                    }

                    if total_checked > 0 && col_hits >= min_col_hits {
                        let density = (total_dark as f32) / (total_checked as f32);
                        let border_density = if border_checked > 0 {
                            (border_dark as f32) / (border_checked as f32)
                        } else {
                            0.0
                        };
                        let center_density = if center_checked > 0 {
                            (center_dark as f32) / (center_checked as f32)
                        } else {
                            0.0
                        };

                        if density >= 0.42 {
                            candidates.push((
                                (x as f32) + (head_w as f32) * 0.5,
                                (y as f32) + (head_h as f32) * 0.5,
                                density,
                                false,
                            ));
                        } else if border_density >= 0.42 && center_density <= 0.30 && density >= 0.24
                        {
                            candidates.push((
                                (x as f32) + (head_w as f32) * 0.5,
                                (y as f32) + (head_h as f32) * 0.5,
                                border_density * 0.9,
                                true,
                            ));
                        }
                    }

                    x += step_x;
                }
                y += step_y;
            }

            // Non-maximum suppression
            candidates.sort_by(|a, b| b.2.total_cmp(&a.2));
            let min_dx = (head_w as f32) * 0.85;
            let min_dy = (head_h as f32) * 0.85;
            let mut picked: Vec<(f32, f32)> = Vec::new();
            let half_step_px = sp * 0.5;

            for &(cx, cy, _score, hollow) in &candidates {
                let too_close = picked
                    .iter()
                    .any(|&(px, py)| (px - cx).abs() < min_dx && (py - cy).abs() < min_dy);
                if !too_close {
                    picked.push((cx, cy));
                    let steps_up = (((staff.bottom_y as f32) - cy) / half_step_px).round() as i32;
                    let midi = diatonic_step_to_midi(staff.is_bass, steps_up);
                    out.push(RawDetectedNote {
                        system_idx: sys_idx,
                        x: cx,
                        midi,
                        is_left: staff.is_bass,
                        duration_beats: if hollow { 2.0 } else { 0.75 },
                        system_spacing: sys_spacing,
                    });
                }
            }
        }
    }

    out
}

// ============================================================================
// Zero-dependency C ABI WebAssembly Exports
// ============================================================================

#[no_mangle]
pub extern "C" fn alloc_u8(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn dealloc_u8(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, 0, len));
    }
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const f32 {
    RESULT_BUF.with(|cell| cell.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    RESULT_BUF.with(|cell| cell.borrow().len())
}

/// Detects staves and writes 7 floats per staff: [y0, y1, y2, y3, y4, spacing, is_bass]
#[no_mangle]
pub unsafe extern "C" fn detect_staves_wasm(
    gray_ptr: *const u8,
    width: usize,
    height: usize,
) -> usize {
    if gray_ptr.is_null() || width == 0 || height == 0 {
        return 0;
    }
    let slice = std::slice::from_raw_parts(gray_ptr, width * height);
    let staves = detect_staves(slice, width, height);
    let count = staves.len();
    RESULT_BUF.with(|cell| {
        let mut buf = cell.borrow_mut();
        buf.clear();
        buf.reserve(count * 7);
        for st in staves {
            buf.push(st.lines_y[0] as f32);
            buf.push(st.lines_y[1] as f32);
            buf.push(st.lines_y[2] as f32);
            buf.push(st.lines_y[3] as f32);
            buf.push(st.lines_y[4] as f32);
            buf.push(st.spacing);
            buf.push(if st.is_bass { 1.0 } else { 0.0 });
        }
    });
    count
}

/// Detects noteheads and writes 6 floats per note: [system_idx, x, midi, is_left, duration_beats, system_spacing]
#[no_mangle]
pub unsafe extern "C" fn extract_noteheads_wasm(
    gray_ptr: *const u8,
    width: usize,
    height: usize,
) -> usize {
    if gray_ptr.is_null() || width == 0 || height == 0 {
        return 0;
    }
    let slice = std::slice::from_raw_parts(gray_ptr, width * height);
    let notes = extract_raw_noteheads(slice, width, height);
    let count = notes.len();
    RESULT_BUF.with(|cell| {
        let mut buf = cell.borrow_mut();
        buf.clear();
        buf.reserve(count * 6);
        for n in notes {
            buf.push(n.system_idx as f32);
            buf.push(n.x);
            buf.push(n.midi as f32);
            buf.push(if n.is_left { 1.0 } else { 0.0 });
            buf.push(n.duration_beats);
            buf.push(n.system_spacing);
        }
    });
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_grand_staff_and_noteheads() {
        let w = 600usize;
        let h = 360usize;
        let mut gray = vec![255u8; w * h];

        // Treble staff at y = 60, 72, 84, 96, 108 (spacing = 12)
        for i in 0..5 {
            let y = 60 + i * 12;
            for x in 40..560 {
                gray[y * w + x] = 40;
            }
        }
        // Bass staff at y = 180, 192, 204, 216, 228 (spacing = 12)
        for i in 0..5 {
            let y = 180 + i * 12;
            for x in 40..560 {
                gray[y * w + x] = 40;
            }
        }

        // Draw filled oval notehead on Treble bottom line E4 (y = 108, x = 180)
        for dy in -5i32..=5 {
            for dx in -7i32..=7 {
                if (dx * dx) as f32 / 49.0 + (dy * dy) as f32 / 25.0 <= 1.0 {
                    let px = (180 + dx) as usize;
                    let py = (108 + dy) as usize;
                    gray[py * w + px] = 15;
                }
            }
        }

        let staves = detect_staves(&gray, w, h);
        assert_eq!(staves.len(), 2);
        assert!(!staves[0].is_bass);
        assert!(staves[1].is_bass);

        let notes = extract_raw_noteheads(&gray, w, h);
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].midi, 64); // E4
        assert!(!notes[0].is_left);
    }
}
