import { useState, useEffect, useCallback, useRef } from 'react';
import type { MediaStream } from 'react-native-webrtc';
import type { InferenceMode } from '@/lib/settings';
import { DriverInference } from '@/modules/driver-inference';
import { sessionLogger } from '@/services/logging/session-logger';
import { InferenceData } from '@/types/inference';
import { useSessionStore } from '@/stores/sessionStore';
import { useOnDeviceInference } from './useOnDeviceInference';
import { useSettings } from './useSettings';
import { useWebRTCInference } from './useWebRTCInference';

export type SessionState = 'idle' | 'starting' | 'active' | 'stopping';

interface UseMonitoringSessionProps {
  // WebSocket signaling endpoint, used when the backend runs inference
  url: string;
}

interface UseMonitoringSessionReturn {
  // Where inference runs
  mode: InferenceMode;
  // Camera stream to preview in WebRTC mode
  stream: MediaStream | null;
  sessionState: SessionState;
  // Latest data from the session
  inferenceData: InferenceData | null;
  clientId: string | null;
  sessionDurationMs: number;
  error: string | null;
  hasCamera: boolean;
  errorDetails: string | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  canRecalibrate: boolean;
  recalibrateHeadPose: () => void;
}

/**
 * Manages the lifecycle of a driver monitoring session.
 * Inference runs on the phone or on the backend, depending on the settings.
 */
export const useMonitoringSession = ({
  url,
}: UseMonitoringSessionProps): UseMonitoringSessionReturn => {
  const { settings, isLoading } = useSettings();
  const mode: InferenceMode = DriverInference ? settings.inferenceMode : 'webrtc';

  // Wait for the settings so the wrong source does not open the camera first.
  const webrtc = useWebRTCInference({ url, enabled: !isLoading && mode === 'webrtc' });
  const onDevice = useOnDeviceInference(!isLoading && mode === 'on-device');
  const source = mode === 'on-device' ? onDevice : webrtc;
  const { status, clientId, onData, start: startSource, stop: stopSource } = source;

  // Tracks session lifecycle
  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const sessionStateRef = useRef<SessionState>('idle');

  // Use a ref to avoid re-rendering on every message
  const latestInferenceRef = useRef<InferenceData | null>(null);

  // Only update state when UI needs it
  const [inferenceData, setInferenceData] = useState<InferenceData | null>(null);
  const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
  const [sessionDurationMs, setSessionDurationMs] = useState(0);

  // Sync session state with the inference source
  useEffect(() => {
    if (status === 'failed') {
      (async () => {
        setInferenceData(null);
        latestInferenceRef.current = null;
        await sessionLogger.endSession();
        setSessionState('idle');
        useSessionStore.getState().setActiveSessionId(null);
      })();
      return;
    }

    if (status === 'connected' && sessionState === 'starting') {
      (async () => {
        await sessionLogger.startSession(clientId);
        setSessionState('active');
        useSessionStore.getState().setActiveSessionId(sessionLogger.getCurrentSessionId());
      })();
    }
  }, [status, sessionState, clientId]);

  useEffect(() => {
    if (sessionState === 'active') {
      if (sessionStartedAt === null) {
        const now = Date.now();
        setSessionStartedAt(now);
        setSessionDurationMs(0);
      }
      return;
    }

    if (sessionState === 'idle') {
      setSessionStartedAt(null);
      setSessionDurationMs(0);
    }
  }, [sessionState, sessionStartedAt]);

  useEffect(() => {
    if (sessionState !== 'active' || sessionStartedAt === null) return;

    const tick = () => {
      setSessionDurationMs(Date.now() - sessionStartedAt);
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [sessionState, sessionStartedAt]);

  useEffect(() => {
    sessionStateRef.current = sessionState;
    useSessionStore.getState().setIsMonitoring(sessionState !== 'idle');
  }, [sessionState]);

  // Subscribe to inference results
  useEffect(() => {
    const handler = (msg: InferenceData) => {
      // Update ref for logging (non-rendering)
      latestInferenceRef.current = msg;

      // Update state only if UI is active and needs it
      if (sessionStateRef.current === 'active') {
        setInferenceData(msg);
      }
    };

    const unsubscribe = onData(handler);
    return () => {
      unsubscribe();
    };
  }, [onData]);

  // Log metrics
  useEffect(() => {
    if (sessionState !== 'active') return;

    const interval = setInterval(() => {
      if (!sessionLogger.getCurrentSessionId()) return;
      sessionLogger.logMetrics(latestInferenceRef.current);
    }, 500);

    return () => clearInterval(interval);
  }, [sessionState]);

  const start = useCallback(async () => {
    if (sessionState !== 'idle') return;

    setSessionState('starting');
    startSource();
  }, [sessionState, startSource]);

  // Stops the monitoring session.
  const stop = useCallback(async () => {
    if (sessionState !== 'active') return;

    setSessionState('stopping');
    stopSource();

    await sessionLogger.endSession();

    useSessionStore.getState().setActiveSessionId(null);

    setSessionState('idle');
    setInferenceData(null);
    latestInferenceRef.current = null;
  }, [sessionState, stopSource]);

  return {
    mode,
    stream: webrtc.stream,
    sessionState,
    clientId,
    hasCamera: source.hasCamera,
    inferenceData,
    sessionDurationMs,
    error: source.error,
    errorDetails: source.errorDetails,
    start,
    stop,
    canRecalibrate: sessionState === 'active' && source.canRecalibrate,
    recalibrateHeadPose: source.recalibrateHeadPose,
  };
};
