import { NativeModule, requireNativeView, requireOptionalNativeModule } from 'expo';
import { Platform, type ViewProps } from 'react-native';
import type { ComponentType } from 'react';
import type { ObjectDetection } from '@/types/inference';

export type Delegate = 'cpu' | 'gpu';

export type InferenceOptions = {
  faceDelegate?: Delegate;
  faceFps?: number;
  objectFps?: number;
};

type FrameResult = {
  /** Size of the upright frame. */
  width: number;
  height: number;
  /** All landmarks as [x1, y1, x2, y2, ...], normalized and unmirrored. Null without a face. */
  landmarks: number[] | null;
  /** Null when the detector has no new result, empty when it found no phone. */
  detections: ObjectDetection[] | null;
};

export type NativeFrame = FrameResult & {
  /** Epoch ms when the frame reached the analyzer. */
  capturedAt: number;
};

export type NativeVideoFrame = FrameResult & {
  /** Position in the video. */
  timestampMs: number;
};

/** Size is that of the analyzed frames. */
export type NativeVideoInfo = { durationMs: number; width: number; height: number };

type Events = {
  onFrame: (frame: NativeFrame) => void;
  /** A fatal error closes the camera. Call prepare() to open it again. */
  onError: (event: { message: string; fatal: boolean }) => void;
};

declare class DriverInferenceModule extends NativeModule<Events> {
  prepare(): Promise<void>;
  start(options: InferenceOptions): Promise<void>;
  stop(): Promise<void>;
  release(): Promise<void>;

  /** Opens a video, replacing any open one. */
  openVideo(uri: string, options: { fps?: number; objectFps?: number }): Promise<NativeVideoInfo>;
  /** Analyzes the next frame of the open video. Resolves to null at the end. */
  nextVideoFrame(): Promise<NativeVideoFrame | null>;
  closeVideo(): Promise<void>;
}

/** Null on platforms and builds without the native module. */
export const DriverInference =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<DriverInferenceModule>('DriverInference')
    : null;

/** Camera preview, or null where the native module is missing. */
export const CameraPreviewView: ComponentType<ViewProps> | null = DriverInference
  ? requireNativeView<ViewProps>('DriverInference')
  : null;
