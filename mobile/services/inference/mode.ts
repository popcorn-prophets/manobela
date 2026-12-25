import type { InferenceMode, Settings } from '@/lib/settings';
import { DriverInference } from '@/modules/driver-inference';

/** The selected mode, or WebRTC where this build cannot analyze video itself. */
export const getInferenceMode = (settings: Settings): InferenceMode =>
  DriverInference ? settings.inferenceMode : 'webrtc';
