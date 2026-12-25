import { describe, expect, it } from 'vitest';
import { InferenceEngine } from '../engine';
import {
  averageEar,
  headAngles,
  leftGazeRatio,
  mouthAspectRatio,
  rightGazeRatio,
} from '../features';
import fixtures from './fixtures/metrics.json';
import { expandPose, flags, frame, phone, type Pose } from './helpers';

/** The port times alerts by duration instead of by frame count, which rounds differently. */
const MAX_FRAME_SHIFT = 2;

/** Python drops the phone state sooner because its detector runs on every frame. */
const PYTHON_MAX_MISSED_PHONE_MS = 300;

type Transitions = Record<string, [frame: number, value: boolean | number][]>;

const runScenario = (scenario: (typeof fixtures.scenarios)[number]) => {
  const engine = new InferenceEngine({ maxMissedPhoneMs: PYTHON_MAX_MISSED_PHONE_MS });
  const transitions: Transitions = {};
  const ear: (number | null)[] = [];
  const mar: (number | null)[] = [];
  let previous: Record<string, boolean | number> = {};
  let index = 0;

  for (const segment of scenario.segments) {
    const landmarks = segment.pose && expandPose(segment.pose as unknown as Pose);
    for (let i = 0; i < segment.frames; i++, index++) {
      if (scenario.recalibrateAt === index) engine.recalibrateHeadPose();
      const { metrics } = engine.process(
        frame((index * 1000) / fixtures.fps, {
          landmarks,
          detections: segment.phone === null ? [] : [phone(segment.phone)],
        })
      );
      const current = flags(metrics!);
      for (const [key, value] of Object.entries(current)) {
        if (previous[key] !== value) (transitions[key] ??= []).push([index, value]);
      }
      previous = current;
      ear.push(metrics!.eye_closure.ear);
      mar.push(metrics!.yawn.mar);
    }
  }
  return { transitions, ear, mar };
};

describe('parity with the Python metrics', () => {
  it('measures the same features', () => {
    for (const expected of fixtures.features) {
      const landmarks = expandPose(expected.pose as unknown as Pose);
      const angles = headAngles(landmarks);
      expect(averageEar(landmarks)).toBeCloseTo(expected.ear, 6);
      expect(mouthAspectRatio(landmarks)).toBeCloseTo(expected.mar, 6);
      expect(angles.yaw).toBeCloseTo(expected.yaw, 6);
      expect(angles.pitch).toBeCloseTo(expected.pitch, 6);
      expect(angles.roll).toBeCloseTo(expected.roll, 6);
      leftGazeRatio(landmarks)!.forEach((v, i) => expect(v).toBeCloseTo(expected.leftGaze[i], 6));
      rightGazeRatio(landmarks)!.forEach((v, i) => expect(v).toBeCloseTo(expected.rightGaze[i], 6));
    }
  });

  it.each(fixtures.scenarios.map((scenario) => [scenario.name, scenario] as const))(
    'changes state at the same time: %s',
    (_, scenario) => {
      const actual = runScenario(scenario).transitions;
      const expected = scenario.transitions as unknown as Transitions;

      expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
      for (const [key, changes] of Object.entries(expected)) {
        expect(
          actual[key].map(([, value]) => value),
          key
        ).toEqual(changes.map(([, v]) => v));
        changes.forEach(([at], i) => {
          expect(Math.abs(actual[key][i][0] - at), `${key} change ${i}`).toBeLessThanOrEqual(
            MAX_FRAME_SHIFT
          );
        });
      }
    }
  );

  it('sends the same landmarks to the overlay', () => {
    // Every coordinate is unique, so a wrong index shows up.
    const landmarks = Array.from({ length: 478 * 2 }, (_, i) => i);
    const { face_landmarks } = new InferenceEngine().process(frame(0, { landmarks }));
    const pairs = (values: number[]) =>
      values.flatMap((x, i) => (i % 2 === 0 ? [`${x},${values[i + 1]}`] : [])).sort();
    expect(pairs(face_landmarks!)).toEqual(
      pairs(fixtures.essentialLandmarks.flatMap((index) => [index * 2, index * 2 + 1]))
    );
  });

  it.each(['blinks', 'yawns'])('smooths EAR and MAR identically at 15 fps: %s', (name) => {
    const scenario = fixtures.scenarios.find((s) => s.name === name)!;
    const actual = runScenario(scenario);
    scenario.ear.forEach((value, i) => expect(actual.ear[i]).toBeCloseTo(value!, 6));
    scenario.mar.forEach((value, i) => expect(actual.mar[i]).toBeCloseTo(value!, 6));
  });
});
