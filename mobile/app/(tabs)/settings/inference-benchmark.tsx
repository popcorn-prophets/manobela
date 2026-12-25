import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, ScrollView, View } from 'react-native';
import { Stack } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { FacialLandmarkOverlay } from '@/components/facial-landmark-overlay';
import { ObjectDetectionOverlay } from '@/components/object-detection-overlay';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import {
  CameraPreviewView,
  DriverInference,
  type Delegate,
  type NativeFrame,
} from '@/modules/driver-inference';
import { useCameraOwnerStore } from '@/stores/cameraOwnerStore';
import { useSessionStore } from '@/stores/sessionStore';
import type { ObjectDetection } from '@/types/inference';
import { percentile } from '@/utils/percentile';

const REPORT_INTERVAL_MS = 10_000;

type Report = {
  elapsedSec: number;
  cameraFps: number;
  faceFps: number;
  objectFps: number;
  latencyP50: number | null;
  latencyP95: number | null;
  faceP95: number | null;
  objectP95: number | null;
  thermal: number;
  resolution: string;
};

type Samples = {
  since: number;
  firstCameraFrame: number | null;
  latency: number[];
  face: number[];
  object: number[];
};

const emptySamples = (): Samples => ({
  since: Date.now(),
  firstCameraFrame: null,
  latency: [],
  face: [],
  object: [],
});

const format = (value: number | null) => (value === null ? '-' : value.toFixed(1));

/**
 * Temporary screen that measures on-device inference. Each report is also logged as
 * "[benchmark]", so long runs can be read from logcat.
 */
export default function InferenceBenchmarkScreen() {
  useKeepAwake();

  const setOwner = useCameraOwnerStore((state) => state.setOwner);
  const [faceDelegate, setFaceDelegate] = useState<Delegate>('cpu');
  const [status, setStatus] = useState<'idle' | 'starting' | 'running'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<NativeFrame | null>(null);
  const [detections, setDetections] = useState<ObjectDetection[] | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [view, setView] = useState({ width: 0, height: 0 });
  const samples = useRef<Samples>(emptySamples());
  const startedAt = useRef(0);

  useEffect(() => {
    if (!DriverInference) return;

    const frames = DriverInference.addListener('onFrame', (next) => {
      const current = samples.current;
      current.firstCameraFrame ??= next.cameraFrames;
      current.latency.push(Date.now() - next.capturedAt);
      current.face.push(next.faceMs);
      if (next.objectMs !== null) current.object.push(next.objectMs);
      setFrame(next);
      if (next.detections) setDetections(next.detections);
    });
    const errors = DriverInference.addListener('onError', ({ message }) => {
      console.warn('[benchmark] error', message);
      setError(message);
    });

    return () => {
      frames.remove();
      errors.remove();
    };
  }, []);

  const lastCameraFrame = useRef(0);
  useEffect(() => {
    if (frame) lastCameraFrame.current = frame.cameraFrames;
  }, [frame]);

  const resolution = frame ? `${frame.width}x${frame.height}` : '-';
  const resolutionRef = useRef(resolution);
  useEffect(() => {
    resolutionRef.current = resolution;
  }, [resolution]);

  useEffect(() => {
    if (status !== 'running') return;

    const timer = setInterval(() => {
      const current = samples.current;
      samples.current = emptySamples();
      const seconds = (Date.now() - current.since) / 1000;
      const next: Report = {
        elapsedSec: Math.round((Date.now() - startedAt.current) / 1000),
        cameraFps:
          current.firstCameraFrame === null
            ? 0
            : (lastCameraFrame.current - current.firstCameraFrame) / seconds,
        faceFps: current.face.length / seconds,
        objectFps: current.object.length / seconds,
        latencyP50: percentile(current.latency, 0.5),
        latencyP95: percentile(current.latency, 0.95),
        faceP95: percentile(current.face, 0.95),
        objectP95: percentile(current.object, 0.95),
        thermal: DriverInference?.getThermalStatus() ?? -1,
        resolution: resolutionRef.current,
      };
      console.log('[benchmark]', JSON.stringify({ faceDelegate, ...next }));
      setReport(next);
    }, REPORT_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [status, faceDelegate]);

  const stop = useCallback(async () => {
    await DriverInference?.release();
    setOwner('webrtc');
    setStatus('idle');
    setFrame(null);
    setDetections(null);
  }, [setOwner]);

  // The screen stays mounted behind other tabs, so this only runs when it is torn down.
  useEffect(
    () => () => {
      void DriverInference?.release();
      setOwner('webrtc');
    },
    [setOwner]
  );

  const start = async () => {
    if (!DriverInference) return;
    if (useSessionStore.getState().activeSessionId) {
      setError('Stop the monitoring session first.');
      return;
    }

    setError(null);
    setReport(null);
    setStatus('starting');
    try {
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new Error('Camera permission denied.');
      }
      setOwner('native');
      await DriverInference.prepare();
      await DriverInference.start({ faceDelegate });
      startedAt.current = Date.now();
      samples.current = emptySamples();
      setStatus('running');
    } catch (err) {
      await stop();
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!DriverInference || !CameraPreviewView) {
    return (
      <View className="flex-1 items-center justify-center p-4">
        <Text>On-device inference is not available in this build.</Text>
      </View>
    );
  }

  const idle = status === 'idle';
  const toggle = (value: Delegate): Delegate => (value === 'cpu' ? 'gpu' : 'cpu');

  return (
    <ScrollView className="flex-1 px-4 py-4">
      <Stack.Screen options={{ title: 'Inference Benchmark' }} />

      <View
        className="mb-4 w-full overflow-hidden rounded-2xl bg-black"
        style={{ aspectRatio: frame ? frame.width / frame.height : 3 / 4 }}
        onLayout={(event) => setView(event.nativeEvent.layout)}>
        <CameraPreviewView style={{ flex: 1 }} />
        {frame && view.width > 0 && (
          <>
            <FacialLandmarkOverlay
              landmarks={frame.landmarks}
              videoWidth={frame.width}
              videoHeight={frame.height}
              viewWidth={view.width}
              viewHeight={view.height}
            />
            <ObjectDetectionOverlay
              detections={detections}
              videoWidth={frame.width}
              videoHeight={frame.height}
              viewWidth={view.width}
              viewHeight={view.height}
            />
          </>
        )}
      </View>

      <View className="mb-4 flex-row gap-2">
        <Button
          variant="outline"
          className="flex-1"
          disabled={!idle}
          onPress={() => setFaceDelegate(toggle)}>
          <Text>Face: {faceDelegate.toUpperCase()}</Text>
        </Button>
        <Button className="flex-1" disabled={status === 'starting'} onPress={idle ? start : stop}>
          <Text>{idle ? 'Start' : 'Stop'}</Text>
        </Button>
      </View>

      {error && <Text className="mb-4 text-destructive">{error}</Text>}

      <Text>Resolution: {resolution}</Text>
      {report ? (
        <>
          <Text>Elapsed: {report.elapsedSec}s</Text>
          <Text>
            FPS: camera {format(report.cameraFps)}, face {format(report.faceFps)}, phone{' '}
            {format(report.objectFps)}
          </Text>
          <Text>
            Frame to JS: p50 {format(report.latencyP50)} ms, p95 {format(report.latencyP95)} ms
          </Text>
          <Text>
            Model p95: face {format(report.faceP95)} ms, phone {format(report.objectP95)} ms
          </Text>
          <Text>Thermal status: {report.thermal}</Text>
        </>
      ) : (
        <Text className="text-muted-foreground">Reports every 10 seconds while running.</Text>
      )}
    </ScrollView>
  );
}
