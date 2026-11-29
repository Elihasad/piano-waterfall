import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { NotePlayer } from '../../audio/pianoSynth';
import { PlaybackClock } from '../../audio/playbackClock';
import { parseMscx, parseMsczBuffer } from '../parsers/msczParser';
import { PITCH_CLASS_COLORS, resolveNoteBarColor } from '../pitchColors';

const SAMPLE_MSCX = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.70">
  <Score>
    <metaTag name="workTitle">Moonlight Prelude</metaTag>
    <metaTag name="composer">Studio Composer</metaTag>
    <Part>
      <Staff id="1">
        <StaffType group="pitched"><name>stdNormal</name></StaffType>
      </Staff>
      <Staff id="2">
        <StaffType group="pitched"><name>stdNormal</name></StaffType>
        <defaultClef>F</defaultClef>
      </Staff>
      <trackName>Piano</trackName>
    </Part>
    <Part>
      <Staff id="3">
        <StaffType group="percussion"><name>stdPercussion</name></StaffType>
      </Staff>
      <Instrument><useDrumset>1</useDrumset></Instrument>
    </Part>
    <Staff id="1">
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <Tempo><tempo>2.0</tempo></Tempo>
          <Dynamic><subtype>mf</subtype></Dynamic>
          <Chord>
            <durationType>half</durationType>
            <Note>
              <pitch>72</pitch>
              <Spanner type="Tie"><next><location><fractions>1/2</fractions></location></next></Spanner>
            </Note>
          </Chord>
          <Chord>
            <durationType>half</durationType>
            <Note>
              <pitch>72</pitch>
              <Spanner type="Tie"><prev><location><fractions>-1/2</fractions></location></prev></Spanner>
            </Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
    <Staff id="2">
      <Measure>
        <voice>
          <Spanner type="Pedal"><next><location><measures>1</measures></location></next></Spanner>
          <Chord>
            <durationType>quarter</durationType>
            <Note><pitch>48</pitch></Note>
          </Chord>
          <Rest><durationType>quarter</durationType></Rest>
          <Chord>
            <durationType>half</durationType>
            <Note><pitch>55</pitch></Note>
          </Chord>
          <Spanner type="Pedal"><prev><location><fractions>-1/1</fractions></location></prev></Spanner>
        </voice>
      </Measure>
    </Staff>
    <Staff id="3">
      <Measure>
        <voice>
          <Chord><durationType>quarter</durationType><Note><pitch>42</pitch></Note></Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;

describe('MuseScore 4.7 native .mscz / .mscx parser', () => {
  it('parses grand-staff .mscx with tempo, ties, sustain pedal, and skips percussion staves', () => {
    const song = parseMscx(SAMPLE_MSCX, 'Moonlight.mscx');
    expect(song.title).toBe('Moonlight Prelude');
    expect(song.composer).toBe('Studio Composer');
    expect(song.sourceFormat).toBe('mscz');
    expect(song.defaultBpm).toBe(120); // 2.0 quarters/sec = 120 BPM
    expect(song.measures).toHaveLength(1);

    // Percussion pitch 42 skipped; tied 72+72 merged into single 4-quarter (2.0s) RH note + 2 LH notes (48, 55)
    expect(song.notes).toHaveLength(3);
    const rh = song.notes.filter((n) => n.hand === 'right');
    const lh = song.notes.filter((n) => n.hand === 'left');
    expect(rh).toHaveLength(1);
    expect(rh[0].midi).toBe(72);
    expect(rh[0].durationSec).toBeCloseTo(2.0, 3);

    expect(lh.map((n) => n.midi)).toEqual([48, 55]);
    expect(lh[0].sustainSec).toBeCloseTo(2.0, 2); // extended to pedal release at end of bar
  });

  it('unpacks compressed .mscz ZIP archives via container.xml', async () => {
    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score/TestPiece.mscx"/></rootfiles></container>`,
    );
    zip.file('score/TestPiece.mscx', SAMPLE_MSCX);
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const song = await parseMsczBuffer(buffer, 'TestPiece.mscz');
    expect(song.title).toBe('Moonlight Prelude');
    expect(song.notes).toHaveLength(3);
  });
});

describe('Studio Mixer, Count-In, ColorNotes, and Live Practice Scoring', () => {
  it('applies independent per-hand gain multipliers and triggers Count-In clicks before bar 1', () => {
    const played: Array<{ midi: number; gainMultiplier?: number }> = [];
    const clicks: boolean[] = [];
    const player: NotePlayer = {
      async unlock() {},
      setPreset() {},
      getPreset: () => 'grand',
      playNote(midi, _dur, _vel, _at, gainMultiplier) {
        played.push({ midi, gainMultiplier });
      },
      playMetronomeClick(accent) {
        clicks.push(accent);
      },
      stopAll() {},
    };

    const song = parseMscx(SAMPLE_MSCX, 'Demo.mscx');
    const clock = new PlaybackClock(player);
    clock.setLeadInSec(2.0);
    clock.setCountIn(true);
    clock.setHandVolumes(0.35, 0.95);
    clock.loadSong(song);
    clock.play();

    // 120 BPM 4/4 -> 2.0s count-in (0.5s per beat)
    expect(clock.getSnapshot().currentTimeSec).toBeCloseTo(-2.0, 2);
    expect(clock.getSnapshot().countInBeat).toBe(1);

    clock.advance(0.55); // crosses beat 1 -> 2
    clock.advance(0.5); // crosses beat 3
    clock.advance(0.5); // crosses beat 4
    expect(clicks.length).toBeGreaterThanOrEqual(3);

    // Cross t = 0 into bar 1
    clock.advance(0.6);
    const rhCall = played.find((p) => p.midi === 72);
    const lhCall = played.find((p) => p.midi === 48);
    expect(rhCall?.gainMultiplier).toBeCloseTo(0.95, 3);
    expect(lhCall?.gainMultiplier).toBeCloseTo(0.35, 3);
  });

  it('scores Perfect, Good, and Miss hits accurately in Wait Mode and maps 12-pitch ColorNotes', () => {
    const player: NotePlayer = {
      async unlock() {},
      setPreset() {},
      getPreset: () => 'grand',
      playNote() {},
      stopAll() {},
    };
    const song = parseMscx(SAMPLE_MSCX, 'ScoreTest.mscx');
    const clock = new PlaybackClock(player);
    clock.loadSong(song);
    clock.setPracticeMode('wait');
    clock.play();

    // Stops at t=0 waiting for MIDI 48 and 72
    clock.advance(0.2);
    expect(clock.getSnapshot().waitingMidis.sort((a, b) => a - b)).toEqual([48, 72]);

    // Hit 72 cleanly on first try -> Perfect
    clock.handleUserNoteOn(72);
    expect(clock.getSnapshot().score.perfect).toBe(1);

    // Press wrong note 50 -> Miss, then press 48 -> Good
    clock.handleUserNoteOn(50);
    clock.handleUserNoteOn(48);
    const sc = clock.getSnapshot().score;
    expect(sc.miss).toBe(1);
    expect(sc.good).toBe(1);
    expect(sc.accuracyPct).toBeGreaterThan(50);

    // Verify 12-pitch ChromaNotes color mapping
    expect(resolveNoteBarColor(60, 'right', 'pitch', '#111111', '#222222')).toBe(
      PITCH_CLASS_COLORS[0],
    );
    expect(resolveNoteBarColor(60, 'left', 'hands', '#111111', '#222222')).toBe('#111111');
  });
});
