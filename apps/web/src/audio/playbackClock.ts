import { clampMidi } from '../core/noteNames';
import { resolveEffectiveHand } from '../core/parsers/handSeparation';
import type { HandControlState, HandSplitMode, NoteEvent, PracticeMode, Song } from '../core/types';
import type { NotePlayer } from './pianoSynth';

export type HitJudgment = 'perfect' | 'good' | 'miss';

export interface PracticeScoreState {
  perfect: number;
  good: number;
  miss: number;
  combo: number;
  maxCombo: number;
  accuracyPct: number;
  lastJudgment: HitJudgment | null;
  lastJudgmentSeq: number;
}

export interface PlaybackSnapshot {
  isPlaying: boolean;
  currentTimeSec: number;
  speedRatio: number;
  transpose: number;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  metronomeEnabled: boolean;
  countInEnabled: boolean;
  countInBeat: number | null;
  practiceMode: PracticeMode;
  waitingMidis: number[];
  hands: HandControlState;
  leftHandVolume: number;
  rightHandVolume: number;
  activeNotes: NoteEvent[];
  score: PracticeScoreState;
}

export class PlaybackClock {
  private player: NotePlayer;
  private song: Song | null = null;
  private isPlaying = false;
  private currentTimeSec = 0;
  private speedRatio = 1;
  private transpose = 0;
  private loopEnabled = false;
  private loopStartMeasure = 1;
  private loopEndMeasure = 1;
  private metronomeEnabled = false;
  private countInEnabled = false;
  private lastMetronomeBeatIdx = -999;
  private practiceMode: PracticeMode = 'listen';
  private waitingMidis = new Set<number>();
  private satisfiedWaitTimeSec = -1;
  private heldUserMidis = new Set<number>();
  private hands: HandControlState = {
    left: { audio: true, visual: true },
    right: { audio: true, visual: true },
  };
  private leftHandVolume = 1.0;
  private rightHandVolume = 1.0;
  private handSplitMode: HandSplitMode = 'auto';
  private cursorTimeSec: number | null = null;
  private audioCursorSec: number | null = null;
  private leadInSec = 0;
  private judgedNoteIds = new Set<string>();
  private currentWaitHadMiss = false;
  private scorePerfect = 0;
  private scoreGood = 0;
  private scoreMiss = 0;
  private scoreCombo = 0;
  private scoreMaxCombo = 0;
  private lastJudgment: HitJudgment | null = null;
  private lastJudgmentSeq = 0;
  private static readonly AUDIO_LOOKAHEAD_REAL_SEC = 0.35;

  constructor(player: NotePlayer) {
    this.player = player;
  }

  private computeStartLeadInSec(song: Song | null = this.song): number {
    if (this.leadInSec <= 0) return 0;
    if (this.countInEnabled && song) {
      const beats = song.measures[0]?.beats || 4;
      const beatType = song.measures[0]?.beatType || 4;
      const secPerBeat = (60 / Math.max(30, song.defaultBpm)) * (4 / beatType);
      return Math.max(1.2, Math.min(4.8, beats * secPerBeat));
    }
    return this.leadInSec;
  }

  resetScore(): void {
    this.judgedNoteIds.clear();
    this.currentWaitHadMiss = false;
    this.scorePerfect = 0;
    this.scoreGood = 0;
    this.scoreMiss = 0;
    this.scoreCombo = 0;
    this.scoreMaxCombo = 0;
    this.lastJudgment = null;
  }

  setLeadInSec(sec: number): void {
    this.leadInSec = Math.max(0, Math.min(5, sec));
  }

  setCountIn(enabled: boolean): void {
    this.countInEnabled = enabled;
    this.lastMetronomeBeatIdx = -999;
    if (!this.isPlaying && this.currentTimeSec < 0 && this.song) {
      this.currentTimeSec = -this.computeStartLeadInSec(this.song);
    }
  }

  setHandVolumes(leftVol: number, rightVol: number): void {
    this.leftHandVolume = Math.max(0, Math.min(1.4, leftVol));
    this.rightHandVolume = Math.max(0, Math.min(1.4, rightVol));
  }

  loadSong(song: Song): void {
    this.player.stopAll();
    this.song = song;
    this.isPlaying = false;
    this.currentTimeSec = -this.computeStartLeadInSec(song);
    this.cursorTimeSec = null;
    this.audioCursorSec = null;
    this.lastMetronomeBeatIdx = -999;
    this.waitingMidis.clear();
    this.satisfiedWaitTimeSec = -1;
    this.loopEnabled = false;
    this.loopStartMeasure = 1;
    this.loopEndMeasure = Math.min(4, Math.max(1, song.measures.length));
    this.resetScore();
  }

  play(): void {
    if (!this.song) return;
    if (this.currentTimeSec >= this.song.durationSec) {
      this.currentTimeSec = -this.computeStartLeadInSec(this.song);
      this.cursorTimeSec = null;
      this.audioCursorSec = null;
      this.satisfiedWaitTimeSec = -1;
      this.lastMetronomeBeatIdx = -999;
      this.resetScore();
    } else {
      this.audioCursorSec = this.currentTimeSec - 0.0001;
    }
    this.isPlaying = true;
    void this.player.unlock();
  }

  pause(): void {
    this.isPlaying = false;
    this.audioCursorSec = null;
    this.player.stopAll();
  }

  togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  restart(): void {
    this.player.stopAll();
    this.waitingMidis.clear();
    this.satisfiedWaitTimeSec = -1;
    this.lastMetronomeBeatIdx = -999;
    this.resetScore();
    if (this.loopEnabled && this.song) {
      const { startSec } = this.getLoopBounds();
      this.currentTimeSec = startSec;
    } else {
      this.currentTimeSec = -this.computeStartLeadInSec(this.song);
    }
    this.cursorTimeSec = null;
    this.audioCursorSec = null;
  }

  seek(timeSec: number): void {
    if (!this.song) return;
    this.player.stopAll();
    this.waitingMidis.clear();
    this.satisfiedWaitTimeSec = -1;
    this.currentTimeSec = Math.max(0, Math.min(this.song.durationSec, timeSec));
    this.cursorTimeSec = this.currentTimeSec - 0.0001;
    this.audioCursorSec = this.currentTimeSec - 0.0001;
  }

  stepMeasure(delta: -1 | 1): void {
    if (!this.song || this.song.measures.length === 0) return;
    const measures = this.song.measures;
    let currentIdx = measures.findIndex(
      (m) =>
        this.currentTimeSec >= m.startTimeSec - 0.005 &&
        this.currentTimeSec < m.endTimeSec - 0.005,
    );
    if (currentIdx === -1) {
      currentIdx =
        this.currentTimeSec >= measures[measures.length - 1].startTimeSec ? measures.length - 1 : 0;
    }

    if (delta === -1 && this.currentTimeSec - measures[currentIdx].startTimeSec > 0.25) {
      this.seek(measures[currentIdx].startTimeSec);
      return;
    }

    const nextIdx = Math.max(0, Math.min(measures.length - 1, currentIdx + delta));
    this.seek(measures[nextIdx].startTimeSec);
  }

  setSpeedRatio(ratio: number): void {
    this.speedRatio = Math.max(0.25, Math.min(2.0, ratio));
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  setTranspose(semitones: number): void {
    this.transpose = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.waitingMidis.clear();
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  setLoop(enabled: boolean, startMeasure?: number, endMeasure?: number): void {
    this.loopEnabled = enabled;
    const maxMeasure = Math.max(1, this.song?.measures.length ?? 1);
    if (startMeasure !== undefined) {
      this.loopStartMeasure = Math.max(1, Math.min(maxMeasure, Math.round(startMeasure)));
    }
    if (endMeasure !== undefined) {
      this.loopEndMeasure = Math.max(
        this.loopStartMeasure,
        Math.min(maxMeasure, Math.round(endMeasure)),
      );
    }
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  setHands(hands: HandControlState): void {
    this.hands = {
      left: { ...hands.left },
      right: { ...hands.right },
    };
    this.waitingMidis.clear();
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  setHandSplitMode(mode: HandSplitMode): void {
    if (this.handSplitMode === mode) return;
    this.handSplitMode = mode;
    this.waitingMidis.clear();
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  setMetronome(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    this.lastMetronomeBeatIdx = -999;
  }

  private recordJudgment(kind: HitJudgment): void {
    if (kind === 'perfect') {
      this.scorePerfect++;
      this.scoreCombo++;
    } else if (kind === 'good') {
      this.scoreGood++;
      this.scoreCombo++;
    } else {
      this.scoreMiss++;
      this.scoreCombo = 0;
    }
    if (this.scoreCombo > this.scoreMaxCombo) {
      this.scoreMaxCombo = this.scoreCombo;
    }
    this.lastJudgment = kind;
    this.lastJudgmentSeq++;
  }

  handleUserNoteOn(midi: number): void {
    const clamped = clampMidi(midi);
    const wasAlreadyHeld = this.heldUserMidis.has(clamped);
    this.heldUserMidis.add(clamped);

    if (this.waitingMidis.size > 0) {
      if (this.waitingMidis.has(clamped)) {
        this.waitingMidis.delete(clamped);
        this.recordJudgment(this.currentWaitHadMiss ? 'good' : 'perfect');
        if (this.waitingMidis.size === 0) {
          this.currentWaitHadMiss = false;
          this.satisfiedWaitTimeSec = this.currentTimeSec;
          this.cursorTimeSec = this.currentTimeSec + 0.0001;
        }
      } else if (!wasAlreadyHeld) {
        this.currentWaitHadMiss = true;
        this.recordJudgment('miss');
      }
      return;
    }

    // Play-along live timing judgment when playing in Listen mode
    if (this.song && this.isPlaying && !wasAlreadyHeld && this.currentTimeSec >= -0.3) {
      let bestNote: NoteEvent | null = null;
      let bestAbsDt = Infinity;
      const windowSec = 0.28 * Math.max(0.6, this.speedRatio);
      for (const note of this.song.notes) {
        if (note.startTimeSec > this.currentTimeSec + windowSec) break;
        if (note.startTimeSec < this.currentTimeSec - windowSec) continue;
        if (this.judgedNoteIds.has(note.id)) continue;
        const effectiveHand = resolveEffectiveHand(note, this.handSplitMode);
        const visible =
          effectiveHand === 'left' ? this.hands.left.visual : this.hands.right.visual;
        if (!visible) continue;
        if (clampMidi(note.midi + this.transpose) !== clamped) continue;
        const absDt = Math.abs(note.startTimeSec - this.currentTimeSec);
        if (absDt < bestAbsDt) {
          bestAbsDt = absDt;
          bestNote = note;
        }
      }

      if (bestNote) {
        this.judgedNoteIds.add(bestNote.id);
        const realDt = bestAbsDt / Math.max(0.25, this.speedRatio);
        this.recordJudgment(realDt <= 0.1 ? 'perfect' : 'good');
      } else if (this.scorePerfect + this.scoreGood > 0) {
        this.recordJudgment('miss');
      }
    }
  }

  setPracticeMode(mode: PracticeMode): void {
    this.practiceMode = mode;
    this.waitingMidis.clear();
    this.currentWaitHadMiss = false;
    this.satisfiedWaitTimeSec = -1;
    if (this.isPlaying) {
      this.player.stopAll();
      this.audioCursorSec = this.currentTimeSec;
    }
  }

  handleUserNoteOff(midi: number): void {
    this.heldUserMidis.delete(clampMidi(midi));
  }

  private getLoopBounds(): { startSec: number; endSec: number } {
    if (!this.song || this.song.measures.length === 0) {
      return { startSec: 0, endSec: this.song?.durationSec ?? 1 };
    }
    const startM = this.song.measures[this.loopStartMeasure - 1] ?? this.song.measures[0];
    const endM =
      this.song.measures[this.loopEndMeasure - 1] ??
      this.song.measures[this.song.measures.length - 1];
    return { startSec: startM.startTimeSec, endSec: endM.endTimeSec };
  }

  private triggerNotesInWindow(
    fromInclusive: number,
    toExclusive: number,
    refSongTimeSec?: number,
    audioNow?: number,
  ): void {
    if (!this.song || toExclusive <= fromInclusive) return;
    for (const note of this.song.notes) {
      if (note.startTimeSec < fromInclusive) continue;
      if (note.startTimeSec >= toExclusive) break;
      const effectiveHand = resolveEffectiveHand(note, this.handSplitMode);
      const handAudioEnabled =
        effectiveHand === 'left' ? this.hands.left.audio : this.hands.right.audio;
      if (!handAudioEnabled) continue;
      const handGain =
        effectiveHand === 'left' ? this.leftHandVolume : this.rightHandVolume;
      if (handGain <= 0.005) continue;

      const pitchedMidi = clampMidi(note.midi + this.transpose);
      const scaledDuration = (note.sustainSec ?? note.durationSec) / this.speedRatio;
      const startAtAudioTime =
        audioNow !== undefined && refSongTimeSec !== undefined
          ? audioNow + Math.max(0, (note.startTimeSec - refSongTimeSec) / this.speedRatio)
          : undefined;
      this.player.playNote(
        pitchedMidi,
        scaledDuration,
        note.velocity,
        startAtAudioTime,
        handGain,
      );
    }
  }

  private findNextWaitEvent(fromInclusive: number, toExclusive: number): {
    timeSec: number;
    requiredMidis: number[];
  } | null {
    if (!this.song) return null;
    let eventTime = -1;
    const required = new Set<number>();

    for (const note of this.song.notes) {
      if (note.startTimeSec < fromInclusive) continue;
      if (note.startTimeSec >= toExclusive) break;
      if (Math.abs(note.startTimeSec - this.satisfiedWaitTimeSec) < 0.005) continue;

      const effectiveHand = resolveEffectiveHand(note, this.handSplitMode);
      const isVisible = effectiveHand === 'left' ? this.hands.left.visual : this.hands.right.visual;
      if (!isVisible) continue;

      if (eventTime < 0) {
        eventTime = note.startTimeSec;
      }
      if (Math.abs(note.startTimeSec - eventTime) <= 0.02) {
        required.add(clampMidi(note.midi + this.transpose));
      } else {
        break;
      }
    }

    if (eventTime < 0 || required.size === 0) return null;
    return { timeSec: eventTime, requiredMidis: Array.from(required) };
  }

  advance(deltaRealSec: number): PlaybackSnapshot {
    if (!this.song || !this.isPlaying || deltaRealSec <= 0) {
      return this.getSnapshot();
    }

    // In Wait Mode, freeze playhead until user presses all waiting keys
    if (this.practiceMode === 'wait' && this.waitingMidis.size > 0) {
      return this.getSnapshot();
    }

    const deltaSongSec = deltaRealSec * this.speedRatio;
    const prevTime = this.currentTimeSec;
    const startWindow = this.cursorTimeSec === null ? prevTime : this.cursorTimeSec;
    let nextTime = prevTime + deltaSongSec;

    if (this.practiceMode === 'wait') {
      const waitEvent = this.findNextWaitEvent(startWindow, nextTime);
      if (waitEvent) {
        this.currentTimeSec = waitEvent.timeSec;
        this.cursorTimeSec = waitEvent.timeSec;
        this.waitingMidis = new Set(waitEvent.requiredMidis);
        // Remove keys already held down
        for (const held of this.heldUserMidis) {
          this.waitingMidis.delete(held);
        }
        if (this.waitingMidis.size === 0) {
          this.satisfiedWaitTimeSec = waitEvent.timeSec;
          this.cursorTimeSec = waitEvent.timeSec + 0.0001;
        }
        return this.getSnapshot();
      }
    }

    const audioNow = this.player.getAudioTime?.() ?? null;
    const lookAheadSong = PlaybackClock.AUDIO_LOOKAHEAD_REAL_SEC * this.speedRatio;

    if (this.loopEnabled) {
      const { startSec, endSec } = this.getLoopBounds();
      const loopLen = Math.max(0.05, endSec - startSec);
      if (prevTime >= endSec) {
        nextTime = startSec + Math.min(deltaSongSec, loopLen);
        this.satisfiedWaitTimeSec = -1;
        this.triggerNotesInWindow(startSec, nextTime);
        this.currentTimeSec = nextTime;
        this.cursorTimeSec = nextTime;
        this.audioCursorSec = nextTime;
        return this.getSnapshot();
      }
      if (nextTime >= endSec) {
        if (audioNow !== null && this.practiceMode === 'listen') {
          const schedFrom = this.audioCursorSec === null ? startWindow : this.audioCursorSec;
          this.triggerNotesInWindow(schedFrom, endSec, nextTime, audioNow);
        } else {
          this.triggerNotesInWindow(startWindow, endSec);
        }
        const overflow = (nextTime - endSec) % loopLen;
        nextTime = startSec + overflow;
        this.satisfiedWaitTimeSec = -1;
        if (audioNow !== null && this.practiceMode === 'listen') {
          const schedTo = Math.min(endSec, nextTime + lookAheadSong);
          this.triggerNotesInWindow(startSec, schedTo, nextTime, audioNow);
          this.audioCursorSec = schedTo;
        } else {
          this.triggerNotesInWindow(startSec, nextTime);
          this.audioCursorSec = nextTime;
        }
        this.currentTimeSec = nextTime;
        this.cursorTimeSec = nextTime;
        return this.getSnapshot();
      }
      if (audioNow !== null && this.practiceMode === 'listen') {
        const schedFrom = this.audioCursorSec === null ? startWindow : this.audioCursorSec;
        const schedTo = Math.min(endSec, nextTime + lookAheadSong);
        this.triggerNotesInWindow(schedFrom, schedTo, nextTime, audioNow);
        this.audioCursorSec = Math.max(this.audioCursorSec ?? schedFrom, schedTo);
        this.currentTimeSec = nextTime;
        this.cursorTimeSec = nextTime;
        return this.getSnapshot();
      }
    }

    if (audioNow !== null && this.practiceMode === 'listen') {
      const schedFrom = this.audioCursorSec === null ? startWindow : this.audioCursorSec;
      const schedTo = Math.min(this.song.durationSec + 0.01, nextTime + lookAheadSong);
      this.triggerNotesInWindow(schedFrom, schedTo, nextTime, audioNow);
      this.audioCursorSec = Math.max(this.audioCursorSec ?? schedFrom, schedTo);
    } else {
      this.triggerNotesInWindow(startWindow, nextTime);
      this.audioCursorSec = Math.max(this.audioCursorSec ?? startWindow, nextTime);
    }

    if (this.song && this.player.playMetronomeClick) {
      const beatsPerMeasure = this.song.measures[0]?.beats || 4;
      const beatType = this.song.measures[0]?.beatType || 4;
      const secPerBeat = (60 / Math.max(30, this.song.defaultBpm)) * (4 / beatType);

      if (nextTime < 0 && this.countInEnabled) {
        const negBeatIdx = Math.floor(nextTime / secPerBeat);
        if (negBeatIdx !== this.lastMetronomeBeatIdx && negBeatIdx >= -beatsPerMeasure) {
          this.lastMetronomeBeatIdx = negBeatIdx;
          this.player.playMetronomeClick(
            negBeatIdx === -beatsPerMeasure,
            audioNow ?? undefined,
          );
        }
      } else if (nextTime >= 0 && this.metronomeEnabled) {
        const beatIdx = Math.floor(nextTime / secPerBeat);
        if (beatIdx !== this.lastMetronomeBeatIdx && beatIdx >= 0) {
          this.lastMetronomeBeatIdx = beatIdx;
          this.player.playMetronomeClick(beatIdx % beatsPerMeasure === 0, audioNow ?? undefined);
        }
      }
    }

    if (nextTime >= this.song.durationSec) {
      this.currentTimeSec = this.song.durationSec;
      this.cursorTimeSec = this.song.durationSec;
      this.audioCursorSec = null;
      this.isPlaying = false;
    } else {
      this.currentTimeSec = nextTime;
      this.cursorTimeSec = nextTime;
    }

    return this.getSnapshot();
  }

  /**
   * Zero-allocation hot-path visual state reader for 60-120fps canvases (e.g. GrandStaffStrip).
   */
  getVisualState(): {
    isPlaying: boolean;
    currentTimeSec: number;
    transpose: number;
    hands: HandControlState;
    waitingMidis: ReadonlySet<number>;
  } {
    return {
      isPlaying: this.isPlaying,
      currentTimeSec: this.currentTimeSec,
      transpose: this.transpose,
      hands: this.hands,
      waitingMidis: this.waitingMidis,
    };
  }

  getSnapshot(): PlaybackSnapshot {
    const activeNotes: NoteEvent[] = [];
    if (this.song && this.song.notes.length > 0) {
      const t = this.currentTimeSec;
      const notes = this.song.notes;
      // Binary search first candidate note (looking back up to 12s for sustained whole/tied notes)
      const searchStart = t - 12;
      let lo = 0;
      let hi = notes.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (notes[mid].startTimeSec < searchStart) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < notes.length; i++) {
        const note = notes[i];
        if (note.startTimeSec > t) break;
        if (note.startTimeSec + note.durationSec > t) {
          const effectiveHand = resolveEffectiveHand(note, this.handSplitMode);
          const visible =
            effectiveHand === 'left' ? this.hands.left.visual : this.hands.right.visual;
          if (visible) {
            activeNotes.push(note);
          }
        }
      }
    }

    let countInBeat: number | null = null;
    if (this.song && this.isPlaying && this.currentTimeSec < -0.02 && this.countInEnabled) {
      const beatsPerMeasure = this.song.measures[0]?.beats || 4;
      const beatType = this.song.measures[0]?.beatType || 4;
      const secPerBeat = (60 / Math.max(30, this.song.defaultBpm)) * (4 / beatType);
      const negBeatIdx = Math.floor(this.currentTimeSec / secPerBeat);
      countInBeat = Math.max(1, Math.min(beatsPerMeasure, beatsPerMeasure + negBeatIdx + 1));
    }

    const totalAttempts = this.scorePerfect + this.scoreGood + this.scoreMiss;
    const accuracyPct =
      totalAttempts > 0
        ? Math.round(((this.scorePerfect + this.scoreGood * 0.75) / totalAttempts) * 100)
        : 100;

    return {
      isPlaying: this.isPlaying,
      currentTimeSec: this.currentTimeSec,
      speedRatio: this.speedRatio,
      transpose: this.transpose,
      loopEnabled: this.loopEnabled,
      loopStartMeasure: this.loopStartMeasure,
      loopEndMeasure: this.loopEndMeasure,
      metronomeEnabled: this.metronomeEnabled,
      countInEnabled: this.countInEnabled,
      countInBeat,
      practiceMode: this.practiceMode,
      waitingMidis: Array.from(this.waitingMidis),
      hands: {
        left: { ...this.hands.left },
        right: { ...this.hands.right },
      },
      leftHandVolume: this.leftHandVolume,
      rightHandVolume: this.rightHandVolume,
      activeNotes,
      score: {
        perfect: this.scorePerfect,
        good: this.scoreGood,
        miss: this.scoreMiss,
        combo: this.scoreCombo,
        maxCombo: this.scoreMaxCombo,
        accuracyPct,
        lastJudgment: this.lastJudgment,
        lastJudgmentSeq: this.lastJudgmentSeq,
      },
    };
  }
}
