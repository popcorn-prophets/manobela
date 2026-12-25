import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid } from 'react-native';
import { DriverInference } from '@/modules/driver-inference';
import { InferenceEngine } from '@/services/inference/engine';
import type { InferenceData } from '@/types/inference';
import type { InferenceSource, InferenceSourceStatus } from '@/types/inference-source';

const openCamera = async () => {
  if (!DriverInference) throw new Error('On-device processing is not available on this phone.');

  const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Camera access is off. Allow it in your phone settings.');
  }
  await DriverInference.prepare();
  return DriverInference;
};

/**
 * Runs the models on the phone. Results keep coming while another tab is showing.
 *
 * @param enabled Holds the camera while true and releases it when it turns false.
 */
export const useOnDeviceInference = (enabled: boolean): InferenceSource => {
  const [status, setStatus] = useState<InferenceSourceStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  // Set while a session is running.
  const engineRef = useRef<InferenceEngine | null>(null);
  const handlersRef = useRef(new Set<(data: InferenceData) => void>());

  useEffect(() => {
    if (!enabled || !DriverInference) return;

    const frames = DriverInference.addListener('onFrame', (frame) => {
      const data = engineRef.current?.process({ ...frame, timestampMs: frame.capturedAt });
      if (data) handlersRef.current.forEach((handler) => handler(data));
    });
    const errors = DriverInference.addListener('onError', ({ message }) => {
      console.error('On-device inference error:', message);
      if (engineRef.current) setError(message);
    });

    // Show the preview early. start() tries again and reports the error if this fails.
    openCamera().catch((err) => console.warn('Failed to open camera', err));

    return () => {
      frames.remove();
      errors.remove();
      engineRef.current = null;
      setStatus('idle');
      setError(null);
      void DriverInference?.release();
    };
  }, [enabled]);

  const start = useCallback(async () => {
    const engine = new InferenceEngine();
    engineRef.current = engine;
    setError(null);
    setStatus('connecting');
    try {
      const inference = await openCamera();
      await inference.start({});
      if (engineRef.current === engine) setStatus('connected');
    } catch (err) {
      if (engineRef.current !== engine) return;
      engineRef.current = null;
      setError(err instanceof Error ? err.message : String(err));
      setStatus('failed');
    }
  }, []);

  const stop = useCallback(() => {
    engineRef.current = null;
    setStatus('idle');
    DriverInference?.stop().catch((err) => console.error('Failed to stop inference', err));
  }, []);

  const recalibrateHeadPose = useCallback(() => {
    engineRef.current?.recalibrateHeadPose();
  }, []);

  const onData = useCallback((handler: (data: InferenceData) => void) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  return {
    status,
    clientId: 'on-device',
    // start() opens the camera if needed, so it also works after permission was denied once.
    hasCamera: true,
    canRecalibrate: status === 'connected',
    error,
    errorDetails: error,
    start,
    stop,
    recalibrateHeadPose,
    onData,
  };
};
