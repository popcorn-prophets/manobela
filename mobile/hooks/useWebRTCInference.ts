import { useCallback, useEffect } from 'react';
import type { MediaStream } from 'react-native-webrtc';
import type { InferenceSource, InferenceSourceStatus } from '@/types/inference-source';
import { useCamera } from './useCamera';
import { useWebRTC } from './useWebRTC';

const toSourceStatus = (
  connectionStatus: RTCPeerConnectionState,
  clientId: string | null,
  error: string | null
): InferenceSourceStatus => {
  switch (connectionStatus) {
    case 'connected':
      // The client ID can arrive after the connection, and the session needs it.
      return clientId ? 'connected' : 'connecting';
    case 'connecting':
    case 'failed':
      return connectionStatus;
    case 'closed':
      // Closed by an error, such as an unreachable server or a lost network.
      return error ? 'failed' : 'idle';
    default:
      return 'idle';
  }
};

interface UseWebRTCInferenceProps {
  // WebSocket signaling endpoint
  url: string;

  // Holds the camera while true and disconnects when it turns false
  enabled: boolean;
}

/**
 * Streams the camera to the backend, which runs the models and sends the results back.
 */
export const useWebRTCInference = ({
  url,
  enabled,
}: UseWebRTCInferenceProps): InferenceSource & { stream: MediaStream | null } => {
  const { localStream: stream } = useCamera(enabled);
  const {
    clientId,
    startConnection,
    cleanup,
    connectionStatus,
    dataChannelState,
    onDataMessage,
    sendDataMessage,
    error,
    errorDetails,
  } = useWebRTC({ url, stream });

  useEffect(() => {
    if (!enabled) return;
    // Clears errors from network changes while the other mode was in use.
    cleanup();
    return () => cleanup();
  }, [enabled, cleanup]);

  const setStreamEnabled = useCallback(
    (streamEnabled: boolean) => {
      stream?.getTracks().forEach((track) => {
        track.enabled = streamEnabled;
      });
    },
    [stream]
  );

  const start = useCallback(() => {
    setStreamEnabled(true);
    if (connectionStatus === 'connected' && clientId) {
      sendDataMessage({ type: 'monitoring-control', action: 'resume' });
    } else {
      startConnection();
    }
  }, [connectionStatus, clientId, setStreamEnabled, sendDataMessage, startConnection]);

  // Keeps the connection open so the next session starts quickly.
  const stop = useCallback(() => {
    if (connectionStatus === 'connected') {
      sendDataMessage({ type: 'monitoring-control', action: 'pause' });
      setStreamEnabled(false);
    } else {
      cleanup();
    }
  }, [connectionStatus, sendDataMessage, setStreamEnabled, cleanup]);

  const recalibrateHeadPose = useCallback(() => {
    sendDataMessage({ type: 'head_pose_recalibrate' });
  }, [sendDataMessage]);

  return {
    stream,
    status: toSourceStatus(connectionStatus, clientId, error),
    clientId,
    hasCamera: stream !== null,
    canRecalibrate: dataChannelState === 'open',
    error,
    errorDetails,
    start,
    stop,
    recalibrateHeadPose,
    onData: onDataMessage,
  };
};
