import { describe, expect, it } from 'vitest';
import { InferenceEngine, type FrameInput } from '../engine';
import fixtures from './fixtures/metrics.json';
import { expandPose, flags, frame, phone, type Pose } from './helpers';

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

  it.each([
    ['a missing face', { landmarks: null }, 'face_missing'],
    ['a turned head', { landmarks: HEAD_TURNED }, 'yaw_alert'],
    ['closed eyes', { landmarks: EYES_CLOSED }, 'eye_closed'],
    ['a phone', { landmarks: NEUTRAL, detections: [phone(0.9)] }, 'phone_usage'],
  ] as const)('does not alert on one frame with %s after a stall', (_, input, key) => {
    const player = createPlayer(every(100));
    player.play(2000, { landmarks: NEUTRAL });
    player.skip(800);
    const metrics = player.play(0, input as Partial<FrameInput>);
    expect(flags(metrics)[key]).toBe(false);
  });

  it('counts a stall while the condition is already running', () => {
    const player = createPlayer(every(100));
    player.play(2000, { landmarks: NEUTRAL });
    player.play(200, { landmarks: null });
    player.skip(700);
    expect(player.play(0, { landmarks: null }).face_missing).toBe(true);
  });

  it.each([
    ['no face', (player: ReturnType<typeof createPlayer>) => player.play(11_000, {})],
    ['a camera pause', (player: ReturnType<typeof createPlayer>) => player.skip(11_000)],
  ])('does not raise the PERCLOS alert on a blink after %s', (_, interrupt) => {
    const player = createPlayer(every(100));
    player.play(20_000, { landmarks: NEUTRAL });
    interrupt(player);
    expect(player.play(200, { landmarks: EYES_CLOSED }).eye_closure.perclos_alert).toBe(false);
    // Eyes that stay closed still raise it.
    expect(player.play(4000, { landmarks: EYES_CLOSED }).eye_closure.perclos_alert).toBe(true);
  });

  it('forgets PERCLOS samples when the clock goes back', () => {
    const player = createPlayer(every(100));
    player.play(10_000, { landmarks: EYES_CLOSED });
    player.skip(-3_600_000);
    expect(player.play(1000, { landmarks: NEUTRAL }).eye_closure.perclos).toBeLessThan(0.2);
  });

  it('measures a full second when recalibrating again right away', () => {
    const engine = new InferenceEngine();
    let now = 0;
    const calibrationTime = () => {
      const start = now;
      do now += 50;
      while (engine.process(frame(now, { landmarks: NEUTRAL })).metrics!.head_pose.calibrating);
      return now - start;
    };
    calibrationTime();
    for (let i = 0; i < 16; i++) engine.process(frame((now += 50), { landmarks: NEUTRAL }));
    engine.recalibrateHeadPose();
    expect(calibrationTime()).toBeGreaterThanOrEqual(1000);
  });

  it('raises the phone alert when the detector is slower than 1 fps', () => {
    const player = createPlayer(every(1100));
    expect(player.play(3300, { detections: [phone(0.9)] }).phone_usage.phone_usage).toBe(true);
  });

  it('ignores other objects', () => {
    const player = createPlayer(every(100));
    const cup = { ...phone(0.9), class_id: 41 };
    expect(player.play(2000, { detections: [cup] }).phone_usage.phone_usage).toBe(false);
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

  it('smooths gaze and the overlay by the tuned amount', () => {
    const glance = poseOf('past_limits', 12);
    const player = createPlayer(every(1000 / 15));
    player.play(2000, { landmarks: NEUTRAL });
    // The glance is just past the limit, so smoothing holds it back for four frames.
    const ms = player.timeUntil({ landmarks: glance }, (m) => m.gaze.gaze_sustained > 0);
    expect(Math.round((ms * 15) / 1000)).toBe(5);

    const engine = new InferenceEngine();
    const at = (ms: number, value: number) =>
      engine.process(frame(ms, { landmarks: new Array(956).fill(value) })).face_landmarks![0];
    at(0, 0);
    expect(at(1000 / 15, 1)).toBeCloseTo(0.8);
  });

  it('hides landmarks when there is no face', () => {
    const engine = new InferenceEngine();
    expect(engine.process(frame(0, { landmarks: NEUTRAL })).face_landmarks).toHaveLength(150);
    expect(engine.process(frame(66, { landmarks: [] })).face_landmarks).toBeNull();
  });
});
