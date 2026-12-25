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

export type NativeFrame = {
  /** Epoch ms when the frame reached the analyzer. */
  capturedAt: number;
  /** Size of the upright frame. */
  width: number;
  height: number;
  /** All landmarks as [x1, y1, x2, y2, ...], normalized and unmirrored. Null without a face. */
  landmarks: number[] | null;
  /** Null when the detector has no new result, empty when it found no phone. */
  detections: ObjectDetection[] | null;
  faceMs: number;
  objectMs: number | null;
  /** Frames the camera delivered since start, including skipped ones. */
  cameraFrames: number;
};

type Events = {
  onFrame: (frame: NativeFrame) => void;
  onError: (event: { message: string }) => void;
};

declare class DriverInferenceModule extends NativeModule<Events> {
  prepare(): Promise<void>;
  start(options: InferenceOptions): Promise<void>;
  stop(): Promise<void>;
  release(): Promise<void>;
  getThermalStatus(): number;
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
