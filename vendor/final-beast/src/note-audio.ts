import { Effect } from "effect";
import type { Point } from "./spatial-affine";

export type NoteIntent = Readonly<{ midi: number; durationMs: number; at: Point }>;
type Voice = Readonly<{ hz: number; gain: number; durationMs: number }>;
export interface NoteDevice {
  unlock(): void;
  play(voice: Voice): void;
  silence(): void;
  state(): string;
  close(): Effect.Effect<void>;
}

/** The listener and source are both in World units. Mute owns no playback state. */
export const makeNoteOutput = Effect.fn("NoteOutput.open")(function* (
  device: NoteDevice,
  listener: () => Point | undefined,
) {
  yield* Effect.addFinalizer(() => device.close());
  let muted = false;
  return {
    unlock: device.unlock,
    silence: device.silence,
    state: device.state,
    muted: () => muted,
    setMuted: (value: boolean) => {
      muted = value;
      if (muted) device.silence();
    },
    play: (note: NoteIntent) => {
      const observed = listener();
      if (muted || !observed) return;
      const distance = Math.hypot(observed.x - note.at.x, observed.y - note.at.y);
      device.play({
        hz: 440 * 2 ** ((note.midi - 69) / 12),
        gain: 0.15 / (1 + (distance / 140) ** 2),
        durationMs: note.durationMs,
      });
    },
  };
});
export type NoteOutput = Effect.Success<ReturnType<typeof makeNoteOutput>>;

/** The browser owns device time and envelopes; the World supplies note intent. */
export function webAudioDevice(): NoteDevice {
  let context: AudioContext | undefined;
  let failed = false;
  const voices = new Map<OscillatorNode, GainNode>();
  const stop = (oscillator: OscillatorNode, gain: GainNode) => {
    oscillator.onended = null;
    oscillator.disconnect();
    gain.disconnect();
    voices.delete(oscillator);
  };
  const silence = () => {
    for (const [oscillator, gain] of voices) {
      oscillator.stop();
      stop(oscillator, gain);
    }
  };
  return {
    unlock: () => {
      try {
        context ??= new AudioContext();
        void context.resume().then(
          () => {
            failed = false;
          },
          () => {
            failed = true;
          },
        );
      } catch {
        failed = true;
      }
    },
    play: ({ hz, gain: amplitude, durationMs }) => {
      if (context?.state !== "running") return;
      const now = context.currentTime;
      const end = now + durationMs / 1000;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.value = hz;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(amplitude, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain).connect(context.destination);
      voices.set(oscillator, gain);
      oscillator.onended = () => stop(oscillator, gain);
      oscillator.start(now);
      oscillator.stop(end);
    },
    silence,
    state: () => (failed ? "unavailable" : (context?.state ?? "awaiting gesture")),
    close: () =>
      Effect.promise(async () => {
        silence();
        if (context && context.state !== "closed") await context.close();
      }),
  };
}
