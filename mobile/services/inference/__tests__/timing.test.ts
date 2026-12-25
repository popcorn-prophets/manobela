import { describe, expect, it } from 'vitest';
import { InferenceEngine, type FrameInput } from '../engine';
import fixtures from './fixtures/metrics.json';
import { expandPose, frame, phone, type Pose } from './helpers';

const segments = (name: string) =>
  fixtures.scenarios.find((scenario) => scenario.name === name)!.segments;
const poseOf = (name: string, segment: number) =>
  expandPose(segments(name)[segment].pose as unknown as Pose);

const NEUTRAL = poseOf('long_closure', 0);
const EYES_CLOSED = poseOf('long_closure', 1);
const HEAD_TURNED = poseOf('head_turns', 1);

type Step = () => number;
const every =
  (ms: number): Step =>
  () =>
    ms;
/** Repeats a fixed irregular pattern that averages about 10 fps. */
const irregular = (): Step => {
  const steps = [60, 180, 70, 90, 140, 65, 100];
  let i = 0;
  return () => steps[i++ % steps.length];
};

/** Feeds frames for a duration and returns the last output. */
const createPlayer = (step: Step) => {
  const engine = new InferenceEngine();
  let now = 0;
  const play = (durationMs: number, input: Partial<FrameInput>) => {
    const end = now + durationMs;
    let metrics = engine.process(frame(now, input)).metrics!;
    while (now + 1 < end) {
      now += step();
      metrics = engine.process(frame(now, input)).metrics!;
    }
    return metrics;
  };
  /** Milliseconds until the condition holds. */
  const timeUntil = (
    input: Partial<FrameInput>,
    condition: (metrics: ReturnType<typeof play>) => boolean
  ) => {
    const start = now;
    while (now - start < 10_000) {
      now += step();
      if (condition(engine.process(frame(now, input)).metrics!)) return now - start;
    }
    throw new Error('Condition was never met');
  };
  return { play, timeUntil, skip: (ms: number) => (now += ms) };
};

describe.each([
  ['15 fps', () => every(1000 / 15), 1000 / 15],
  ['8 fps', () => every(125), 125],
  ['irregular frames', irregular, 180],
])('alert timing at %s', (_, createStep, longestStep) => {
  // Allow for smoothing to settle and for the frame that crosses the limit.
  const slack = longestStep * 2 + 70;

  it('raises the eye closure alert after 0.3 s', () => {
    const player = createPlayer(createStep());
    player.play(2000, { landmarks: NEUTRAL });
    const ms = player.timeUntil({ landmarks: EYES_CLOSED }, (m) => m.eye_closure.eye_closed);
    expect(ms).toBeGreaterThanOrEqual(299);
    expect(ms).toBeLessThanOrEqual(300 + slack);
  });

  it('raises the head pose alert after 0.5 s', () => {
    const player = createPlayer(createStep());
    player.play(2000, { landmarks: NEUTRAL });
    const ms = player.timeUntil({ landmarks: HEAD_TURNED }, (m) => m.head_pose.yaw_alert);
    expect(ms).toBeGreaterThanOrEqual(499);
    expect(ms).toBeLessThanOrEqual(500 + slack);
  });

  it('reports a missing face after 0.5 s', () => {
    const player = createPlayer(createStep());
    player.play(1000, { landmarks: NEUTRAL });
    const ms = player.timeUntil({ landmarks: null }, (m) => m.face_missing);
    expect(ms).toBeGreaterThanOrEqual(499);
    expect(ms).toBeLessThanOrEqual(500 + slack);
  });
});

describe('gaps and sparse results', () => {
  it('does not count a pause in the camera as closed eyes', () => {
    const player = createPlayer(every(100));
    player.play(2000, { landmarks: NEUTRAL });
    player.play(200, { landmarks: EYES_CLOSED });
    player.skip(5000);
    expect(player.play(0, { landmarks: EYES_CLOSED }).eye_closure.eye_closed).toBe(false);
  });

  it('keeps the phone alert through one missed detection at 3 fps', () => {
    const engine = new InferenceEngine();
    // One detector result for every five frames.
    const results = [true, true, true, false, true, false, false, false];
    const seen = results.map((found, i) => {
      const at = i * 333;
      const output = engine.process(frame(at, { detections: found ? [phone(0.8)] : [] }));
      for (let j = 1; j < 5; j++) engine.process(frame(at + j * 66, { detections: null }));
      return output.metrics!.phone_usage.phone_usage;
    });
    expect(seen).toEqual([false, false, true, true, true, true, true, false]);
  });

  it('measures a face the same in any frame shape', () => {
    // The same face pixels in a 480x640 frame instead of 320x480.
    const scaled = NEUTRAL.map((value, i) =>
      i % 2 === 0 ? (value * 320) / 480 : (value * 480) / 640
    );
    const ear = (landmarks: number[], width: number, height: number) =>
      new InferenceEngine().process(frame(0, { landmarks, width, height })).metrics!.eye_closure
        .ear;
    expect(ear(scaled, 480, 640)).toBeCloseTo(ear(NEUTRAL, 320, 480)!, 6);
  });

  it('hides landmarks when there is no face', () => {
    const engine = new InferenceEngine();
    expect(engine.process(frame(0, { landmarks: NEUTRAL })).face_landmarks).toHaveLength(150);
    expect(engine.process(frame(66, { landmarks: [] })).face_landmarks).toBeNull();
  });
});
