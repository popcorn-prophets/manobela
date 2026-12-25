/** Flat [x1, y1, x2, y2, ...] list of all 478 MediaPipe face landmarks. */
export type Landmarks = readonly number[];

const LEFT_EYE = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
const RIGHT_EYE = [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249];
const INNER_LIP = [
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
];
const OUTER_LIP = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146,
];
const NOSE = [4, 1, 195];

/** Landmarks drawn by the overlay. */
const ESSENTIAL_LANDMARKS = [...LEFT_EYE, ...RIGHT_EYE, ...INNER_LIP, ...OUTER_LIP, ...NOSE];

export const getEssentialLandmarks = (landmarks: Landmarks): number[] =>
  ESSENTIAL_LANDMARKS.flatMap((index) => [landmarks[index * 2], landmarks[index * 2 + 1]]);

/** Width / height of the frames the metric thresholds were tuned on (320x480). */
const REFERENCE_ASPECT_RATIO = 2 / 3;

/**
 * Normalized coordinates stretch with the frame shape, which changes ratios such as EAR. This
 * rescales x so a face measures the same as it would in a reference frame.
 */
export const toReferenceAspect = (
  landmarks: Landmarks,
  width: number,
  height: number
): Landmarks => {
  const scale = width / height / REFERENCE_ASPECT_RATIO;
  return landmarks.map((value, i) => (i % 2 === 0 ? value * scale : value));
};
