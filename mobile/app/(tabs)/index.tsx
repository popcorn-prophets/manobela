import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Alert, View, ScrollView, StyleSheet } from 'react-native';
import { RTCView } from 'react-native-webrtc';
import { useKeepAwake } from 'expo-keep-awake';
import { useLowBattery } from '@/hooks/useLowBattery';
import { useMonitoringSession } from '@/hooks/useMonitoringSession';
import { useAlerts } from '@/hooks/useAlerts';
import { MediaStreamView } from '@/components/media-stream-view';
import { ConnectionStatus } from '@/components/connection-status';
import { Stack, useRouter } from 'expo-router';
import { MetricsDisplay } from '@/components/metrics/metrics-display';
import { Text } from '@/components/ui/text';
import { useSettings } from '@/hooks/useSettings';
import { useCoordinationStore } from '@/stores/coordinationStore';
import { speak } from '@/services/speech';
import { CameraPreviewView } from '@/modules/driver-inference';

export default function MonitorScreen() {
  useKeepAwake();

  const router = useRouter();
  const { settings } = useSettings();
  const {
    shouldStartMonitoring,
    shouldStopMonitoring,
    clearMonitoringRequest,
    clearMonitoringStopRequest,
    requestNavigationStart,
    requestNavigationStop,
    setCoordinating,
  } = useCoordinationStore();

  const wsUrl = useMemo(() => {
    const baseUrl = settings.wsBaseUrl || process.env.EXPO_PUBLIC_WS_BASE || '';
    return baseUrl ? `${baseUrl}/driver-monitoring` : '';
  }, [settings.wsBaseUrl]);

  const {
    mode,
    stream,
    sessionState,
    inferenceData,
    clientId,
    error,
    hasCamera,
    start,
    stop,
    sessionDurationMs,
    recalibrateHeadPose,
    canRecalibrate,
  } = useMonitoringSession({ url: wsUrl });

  useAlerts({
    metrics: inferenceData?.metrics ?? null,
    enabled: sessionState === 'active',
    enableSpeechAlerts: settings.enableSpeechAlerts,
    enableHapticAlerts: settings.enableHapticAlerts,
  });

  const handleLowBattery = useCallback((level: number) => {
    Alert.alert(
      'Low Battery',
      `Battery is at ${Math.round(level * 100)}%. Please consider charging your phone.`
    );
  }, []);
  useLowBattery(0.25, handleLowBattery, sessionState === 'active');

  const handleStop = useCallback(() => {
    stop();

    // Auto-stop navigation when monitoring stops (if enabled)
    if (settings.enableAutoCoordination && !useCoordinationStore.getState().isCoordinating) {
      setCoordinating(true);
      requestNavigationStop();
      // Reset coordination flag after a delay
      setTimeout(() => setCoordinating(false), 1000);
    }
  }, [stop, settings.enableAutoCoordination, requestNavigationStop, setCoordinating]);

  const handleToggle = useCallback(() => {
    if (sessionState === 'idle') {
      start();
    } else if (sessionState === 'active') {
      handleStop();
    }
  }, [sessionState, start, handleStop]);

  // Auto-start navigation when monitoring starts (if enabled)
  // Also check if navigation is already active to avoid unnecessary coordination
  useEffect(() => {
    if (
      settings.enableAutoCoordination &&
      sessionState === 'active' &&
      !useCoordinationStore.getState().isCoordinating &&
      !useCoordinationStore.getState().shouldStartNavigation
    ) {
      setCoordinating(true);
      requestNavigationStart();
      // Navigate to maps tab
      router.push('/(tabs)/maps');
      // Reset coordination flag after a delay
      setTimeout(() => setCoordinating(false), 1000);
      // Play audio prompt if speech alerts are enabled
      if (settings.enableSpeechAlerts) {
        speak('Where do you want to go?');
      }
    }
  }, [
    sessionState,
    settings.enableAutoCoordination,
    requestNavigationStart,
    setCoordinating,
    router,
    settings.enableSpeechAlerts,
  ]);

  // Listen for requests to start monitoring from navigation
  useEffect(() => {
    if (!shouldStartMonitoring || sessionState === 'stopping') return;
    // Clear it even if already monitoring, or it would restart the session after a stop.
    clearMonitoringRequest();
    if (sessionState === 'idle') start();
  }, [shouldStartMonitoring, sessionState, start, clearMonitoringRequest]);

  // Listen for requests to stop monitoring from navigation
  useEffect(() => {
    if (!shouldStopMonitoring || sessionState === 'starting') return;
    // Clear it even if not monitoring, or it would stop the next session.
    clearMonitoringStopRequest();
    if (sessionState === 'active') stop();
  }, [shouldStopMonitoring, sessionState, stop, clearMonitoringStopRequest]);

  const aspectRatio = useMemo(() => {
    const [defaultWidth, defaultHeight] = mode === 'on-device' ? [480, 640] : [320, 480];
    const width = inferenceData?.resolution?.width ?? defaultWidth;
    const height = inferenceData?.resolution?.height ?? defaultHeight;
    return width / height;
  }, [mode, inferenceData?.resolution?.width, inferenceData?.resolution?.height]);

  let preview = null;
  if (mode === 'on-device' && CameraPreviewView) {
    preview = <CameraPreviewView style={StyleSheet.absoluteFill} />;
  } else if (stream) {
    preview = (
      <RTCView
        streamURL={stream.toURL()}
        objectFit="cover"
        style={StyleSheet.absoluteFill}
        mirror
      />
    );
  }

  const isCalibrating = inferenceData?.metrics?.head_pose?.calibrating === true;

  const lastErrorRef = useRef<string | null>(null);

  useEffect(() => {
    // Forget the last error on each attempt, so failing the same way twice shows it twice.
    if (!error || sessionState === 'starting') {
      lastErrorRef.current = null;
      return;
    }
    if (error === lastErrorRef.current) return;
    lastErrorRef.current = error;
    Alert.alert(mode === 'on-device' ? 'Monitoring Error' : 'Connection Error', error);
  }, [error, mode, sessionState]);

  return (
    <ScrollView className="flex-1 px-2 py-1">
      <Stack.Screen options={{ title: 'Monitor' }} />

      <ConnectionStatus sessionState={sessionState} clientId={clientId} error={error} />

      <View className="relative mb-4 w-full">
        <MediaStreamView
          preview={preview}
          sessionState={sessionState}
          sessionDurationMs={sessionDurationMs}
          inferenceData={inferenceData}
          hasCamera={hasCamera}
          onToggle={handleToggle}
          onRecalibrateHeadPose={recalibrateHeadPose}
          recalibrateEnabled={canRecalibrate}
          style={{
            width: '100%',
            aspectRatio,
          }}
        />

        {sessionState === 'active' && isCalibrating && (
          <View className="absolute bottom-24 left-0 right-0 items-center" pointerEvents="none">
            <View className="rounded-full bg-black/60 px-3 py-1">
              <Text className="text-xs text-white">Calibrating head pose...</Text>
            </View>
          </View>
        )}
      </View>

      <MetricsDisplay sessionState={sessionState} metricsOutput={inferenceData?.metrics ?? null} />
    </ScrollView>
  );
}
