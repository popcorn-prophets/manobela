import type { InferenceData } from './inference';

export type InferenceSourceStatus = 'idle' | 'connecting' | 'connected' | 'failed';

/** Something that watches the driver and produces inference data for a monitoring session. */
export interface InferenceSource {
  status: InferenceSourceStatus;

  /** Identifies the source in session logs. Null until it is known. */
  clientId: string | null;

  /** Whether a session can be started. */
  hasCamera: boolean;
  canRecalibrate: boolean;

  error: string | null;
  errorDetails: string | null;

  /** Moves status to connected or failed. */
  start: () => void;
  stop: () => void;
  recalibrateHeadPose: () => void;

  /** Subscribes to results and returns an unsubscribe function. */
  onData: (handler: (data: InferenceData) => void) => () => void;
}
