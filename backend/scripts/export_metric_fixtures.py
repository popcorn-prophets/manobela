"""
Export reference outputs of the Python metrics for the TypeScript port in
mobile/services/inference. Run from the backend folder:

    uv run python -m scripts.export_metric_fixtures
"""

import json
import math
import random
from pathlib import Path

from app.core.config import settings

# Metrics read this when they are created.
settings.target_fps = 15

from app.services.face_landmarks import ESSENTIAL_LANDMARKS  # noqa: E402
from app.services.metrics.frame_context import FrameContext  # noqa: E402
from app.services.metrics.metric_manager import (  # noqa: E402
    MetricManager,
    MetricsOutput,
)
from app.services.metrics.utils.ear import average_ear  # noqa: E402
from app.services.metrics.utils.eye_gaze_ratio import (  # noqa: E402
    left_eye_gaze_ratio,
    right_eye_gaze_ratio,
)
from app.services.metrics.utils.head_pose_2d import (  # noqa: E402
    compute_head_pose_angles_2d,
)
from app.services.metrics.utils.mar import compute_mar  # noqa: E402
from app.services.object_detector import ObjectDetection  # noqa: E402

FPS = 15
OUTPUT = (
    Path(__file__).resolve().parents[2]
    / "mobile/services/inference/__tests__/fixtures/metrics.json"
)

Pose = dict[int, tuple[float, float]]


def pose(
    ear=0.3,
    mar=0.1,
    gaze_x=0.5,
    gaze_y=0.5,
    yaw=0.0,
    pitch=0.0,
    roll=0.0,
    right_gaze_x=None,
) -> Pose:
    """Place the landmarks the metrics read so they measure the given values."""
    points: Pose = {}

    # Eyes, 0.08 wide.
    for corners, upper, lower, lids, iris, mirror in (
        ((33, 133), (160, 158), (144, 153), (159, 145), range(468, 473), False),
        ((362, 263), (385, 387), (380, 373), (386, 374), range(473, 478), True),
    ):
        left = 0.56 if mirror else 0.36
        half = 0.08 * ear / 2
        # The outer corners are 0.28 apart.
        slope = 0.14 * math.tan(math.radians(roll))
        y = 0.4 + (slope if mirror else -slope)
        points[corners[0]] = (left, y)
        points[corners[1]] = (left + 0.08, y)
        for i in range(2):
            points[upper[i]] = (left + 0.025 + 0.03 * i, y - half)
            points[lower[i]] = (left + 0.025 + 0.03 * i, y + half)
        points[lids[0]] = (left + 0.04, y - half)
        points[lids[1]] = (left + 0.04, y + half)
        eye_gaze_x = gaze_x if mirror or right_gaze_x is None else right_gaze_x
        x_ratio = 1 - eye_gaze_x if mirror else eye_gaze_x
        for index in iris:
            points[index] = (left + 0.08 * x_ratio, y - half + 2 * half * gaze_y)

    # Mouth, 0.12 wide.
    points[61], points[291] = (0.44, 0.65), (0.56, 0.65)
    points[13], points[14] = (0.5, 0.65 - 0.06 * mar), (0.5, 0.65 + 0.06 * mar)

    # Head outline around the nose.
    nose_y = 0.5 - pitch / 100 * 0.5
    points[4] = (0.5, nose_y)
    points[10], points[175] = (0.5, 0.25), (0.5, 0.75)
    points[234] = (0.5 - 0.15 * (1 - yaw / 60), nose_y)
    points[454] = (0.5 + 0.15 * (1 + yaw / 60), nose_y)
    return points


def expand(points: Pose) -> list[tuple[float, float]]:
    return [points.get(i, (0.0, 0.0)) for i in range(478)]


def seconds(value: float) -> int:
    return round(value * FPS)


# Each segment is (duration in seconds, pose or None without a face, phone confidence).
Segment = tuple[float, Pose | None, float | None]

CALIBRATE: Segment = (2.0, pose(), None)
BLINK: list[Segment] = [(0.14, pose(ear=0.05), None), (1.0, pose(), None)]
SCENARIOS: dict[str, list[Segment]] = {
    "blinks": [CALIBRATE] + BLINK * 4,
    "long_closure": [
        CALIBRATE,
        (7.0, pose(ear=0.05), None),
        (12.0, pose(), None),
    ],
    "half_closed_keeps_state": [
        CALIBRATE,
        (1.0, pose(ear=0.05), None),
        (1.0, pose(ear=0.132), None),
        (1.0, pose(), None),
    ],
    "yawns": [
        CALIBRATE,
        (2.0, pose(mar=0.9), None),
        (1.0, pose(), None),
        (0.2, pose(mar=0.9), None),
        (1.0, pose(), None),
        (1.5, pose(mar=0.8), None),
        (1.0, pose(), None),
    ],
    "head_turns": [
        CALIBRATE,
        (1.5, pose(yaw=50), None),
        (1.0, pose(), None),
        (1.5, pose(pitch=-25), None),
        (1.0, pose(), None),
        (1.5, pose(roll=30), None),
        (1.0, pose(roll=5), None),
    ],
    "off_center_baseline": [
        (2.0, pose(yaw=30, pitch=10), None),
        (1.5, pose(yaw=-20, pitch=10), None),
        (1.0, pose(yaw=30, pitch=10), None),
    ],
    "gaze_away": [
        CALIBRATE,
        (1.5, pose(gaze_x=0.9), None),
        (1.0, pose(), None),
        (1.5, pose(gaze_y=0.1), None),
        (1.0, pose(ear=0.05, gaze_x=0.9), None),
        (1.0, pose(), None),
    ],
    "face_lost": [
        CALIBRATE,
        (0.3, None, None),
        (1.0, pose(), None),
        (4.0, None, None),
        (2.0, pose(yaw=20), None),
    ],
    "face_lost_while_turned": [
        CALIBRATE,
        (0.2, pose(yaw=50), None),
        (0.6, None, None),
        (1.0, pose(yaw=50), None),
        (1.0, pose(), None),
    ],
    "phone": [
        CALIBRATE,
        (1.5, pose(), 0.8),
        (0.2, pose(), None),
        (1.0, pose(), 0.8),
        (1.0, pose(), None),
        (1.0, pose(), 0.4),
    ],
    # Just inside each limit, which must not alert, then just past it.
    "inside_limits": [
        CALIBRATE,
        (1.5, pose(yaw=44), None),
        (1.5, pose(pitch=-19), None),
        (1.5, pose(roll=24), None),
        (1.5, pose(mar=0.58), None),
        (1.5, pose(ear=0.145), None),
        (1.5, pose(gaze_x=0.63), None),
        (1.5, pose(), 0.48),
    ],
    "past_limits": [
        CALIBRATE,
        (1.5, pose(yaw=46), None),
        (1.0, pose(), None),
        (1.5, pose(pitch=-21), None),
        (1.0, pose(), None),
        (1.5, pose(roll=26), None),
        (1.0, pose(), None),
        (1.5, pose(mar=0.62), None),
        (1.0, pose(mar=0.56), None),
        (1.0, pose(mar=0.52), None),
        (1.0, pose(ear=0.12), None),
        (1.0, pose(), None),
        (1.5, pose(gaze_x=0.67), None),
        (1.0, pose(), None),
        (1.5, pose(), 0.52),
    ],
    "one_eye_gaze": [
        CALIBRATE,
        (1.5, pose(right_gaze_x=0.9), None),
        (1.0, pose(), None),
        (1.5, pose(gaze_x=0.9, right_gaze_x=0.5), None),
    ],
}

RECALIBRATE_AT = {"off_center_baseline": seconds(2.7)}


def flags(output: MetricsOutput) -> dict[str, bool | int]:
    return {
        "face_missing": output["face_missing"],
        "eye_closed": output["eye_closure"]["eye_closed"],
        "perclos_alert": output["eye_closure"]["perclos_alert"],
        "yawning": output["yawn"]["yawning"],
        "yawn_count": output["yawn"]["yawn_count"],
        "yaw_alert": output["head_pose"]["yaw_alert"],
        "pitch_alert": output["head_pose"]["pitch_alert"],
        "roll_alert": output["head_pose"]["roll_alert"],
        "calibrating": output["head_pose"]["calibrating"],
        "gaze_alert": output["gaze"]["gaze_alert"],
        "phone_usage": output["phone_usage"]["phone_usage"],
    }


def run_scenario(name: str) -> dict:
    manager = MetricManager()
    segments = []
    transitions: dict[str, list] = {}
    previous: dict = {}
    ear, mar = [], []
    index = 0

    for duration, points, phone in SCENARIOS[name]:
        frames = seconds(duration)
        segments.append({"frames": frames, "pose": points, "phone": phone})
        for _ in range(frames):
            if RECALIBRATE_AT.get(name) == index:
                manager.reset_head_pose_baseline()
            detections = (
                []
                if phone is None
                else [ObjectDetection(bbox=[0, 0, 1, 1], conf=phone, class_id=67)]
            )
            output = manager.update(
                FrameContext(
                    face_landmarks=expand(points) if points else [],
                    object_detections=detections,
                )
            )
            ear.append(output["eye_closure"]["ear"])
            mar.append(output["yawn"]["mar"])
            current = flags(output)
            for key, value in current.items():
                if previous.get(key) != value:
                    transitions.setdefault(key, []).append([index, value])
            previous = current
            index += 1

    return {
        "name": name,
        "recalibrateAt": RECALIBRATE_AT.get(name),
        "segments": segments,
        "transitions": transitions,
        "ear": ear,
        "mar": mar,
    }


def random_features(count: int = 40) -> list[dict]:
    rng = random.Random(0)
    result = []
    for _ in range(count):
        points = {
            index: (x + rng.uniform(-0.01, 0.01), y + rng.uniform(-0.01, 0.01))
            for index, (x, y) in pose().items()
        }
        landmarks = expand(points)
        yaw, pitch, roll = compute_head_pose_angles_2d(landmarks)
        result.append(
            {
                "pose": points,
                "ear": average_ear(landmarks),
                "mar": compute_mar(landmarks),
                "leftGaze": left_eye_gaze_ratio(landmarks),
                "rightGaze": right_eye_gaze_ratio(landmarks),
                "yaw": yaw,
                "pitch": pitch,
                "roll": roll,
            }
        )
    return result


if __name__ == "__main__":
    fixtures = {
        "fps": FPS,
        "essentialLandmarks": ESSENTIAL_LANDMARKS,
        "features": random_features(),
        "scenarios": [run_scenario(name) for name in SCENARIOS],
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(fixtures, separators=(",", ":")) + "\n")
    print(f"Wrote {OUTPUT}")
