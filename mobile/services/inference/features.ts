import type { Landmarks } from './landmarks';

/** Measurements taken from the landmarks of a single frame. */

const x = (landmarks: Landmarks, index: number) => landmarks[index * 2];
const y = (landmarks: Landmarks, index: number) => landmarks[index * 2 + 1];

const distance = (landmarks: Landmarks, a: number, b: number) =>
  Math.hypot(x(landmarks, a) - x(landmarks, b), y(landmarks, a) - y(landmarks, b));

const LEFT_EAR = [33, 160, 158, 133, 153, 144];
const RIGHT_EAR = [362, 385, 387, 263, 373, 380];

const eyeAspectRatio = (landmarks: Landmarks, [p1, p2, p3, p4, p5, p6]: number[]) => {
  const width = distance(landmarks, p1, p4);
  if (width === 0) return 0;
  return (distance(landmarks, p2, p6) + distance(landmarks, p3, p5)) / (2 * width);
};

/** Eye aspect ratio averaged over both eyes. Lower means more closed. */
export const averageEar = (landmarks: Landmarks) =>
  (eyeAspectRatio(landmarks, LEFT_EAR) + eyeAspectRatio(landmarks, RIGHT_EAR)) / 2;

/** Mouth aspect ratio. Higher means more open. */
export const mouthAspectRatio = (landmarks: Landmarks): number | null => {
  const width = distance(landmarks, 61, 291);
  return width <= 1e-9 ? null : distance(landmarks, 13, 14) / width;
};

/** Iris position within the eye, where [0.5, 0.5] is centered. */
export type GazeRatio = [horizontal: number, vertical: number];

type Eye = { corners: [number, number]; lids: [number, number]; iris: number[] };

const LEFT_EYE: Eye = { corners: [33, 133], lids: [159, 145], iris: [468, 469, 470, 471, 472] };
const RIGHT_EYE: Eye = { corners: [362, 263], lids: [386, 374], iris: [473, 474, 475, 476, 477] };

const gazeRatio = (landmarks: Landmarks, { corners, lids, iris }: Eye): GazeRatio | null => {
  const width = x(landmarks, corners[1]) - x(landmarks, corners[0]);
  const height = y(landmarks, lids[1]) - y(landmarks, lids[0]);
  if (width === 0 || height === 0) return null;

  const irisX = iris.reduce((sum, i) => sum + x(landmarks, i), 0) / iris.length;
  const irisY = iris.reduce((sum, i) => sum + y(landmarks, i), 0) / iris.length;
  return [(irisX - x(landmarks, corners[0])) / width, (irisY - y(landmarks, lids[0])) / height];
};

export const leftGazeRatio = (landmarks: Landmarks) => gazeRatio(landmarks, LEFT_EYE);

/** Mirrored horizontally so both eyes share the same direction. */
export const rightGazeRatio = (landmarks: Landmarks): GazeRatio | null => {
  const ratio = gazeRatio(landmarks, RIGHT_EYE);
  return ratio && [1 - ratio[0], ratio[1]];
};

export type HeadAngles = { yaw: number; pitch: number; roll: number };

const NOSE_TIP = 4;
const CHIN = 175;
const FOREHEAD = 10;
const LEFT_CHEEK = 234;
const RIGHT_CHEEK = 454;
const LEFT_EYE_OUTER = 33;
const RIGHT_EYE_OUTER = 263;

// Empirical factors that turn landmark ratios into approximate degrees.
const YAW_SCALE = 60;
const PITCH_SCALE = 100;

/** Approximate head angles in degrees from 2D landmarks. */
export const headAngles = (landmarks: Landmarks): HeadAngles => {
  const left = distance(landmarks, NOSE_TIP, LEFT_CHEEK);
  const right = distance(landmarks, NOSE_TIP, RIGHT_CHEEK);
  const yaw = left + right === 0 ? 0 : ((right - left) / (left + right)) * YAW_SCALE;

  const chin = y(landmarks, CHIN);
  const forehead = y(landmarks, FOREHEAD);
  const faceHeight = Math.abs(chin - forehead);
  const noseOffset = y(landmarks, NOSE_TIP) - (chin + forehead) / 2;
  const pitch = faceHeight === 0 ? 0 : -(noseOffset / faceHeight) * PITCH_SCALE;

  const roll =
    Math.atan2(
      y(landmarks, RIGHT_EYE_OUTER) - y(landmarks, LEFT_EYE_OUTER),
      x(landmarks, RIGHT_EYE_OUTER) - x(landmarks, LEFT_EYE_OUTER)
    ) *
    (180 / Math.PI);

  return { yaw, pitch, roll };
};
