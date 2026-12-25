import { Alert } from 'react-native';

import { useEffect, useRef, useState } from 'react';

import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import type { SelectedVideo, VideoProcessingResponse } from '@/types/video';
import type { InferenceMode } from '@/lib/settings';
import { DriverInference } from '@/modules/driver-inference';
import { analyzeVideo } from '@/services/inference/analyze-video';
import { sessionLogger } from '@/services/logging/session-logger';
import { useSessionStore } from '@/stores/sessionStore';

const KEEP_AWAKE_TAG = 'video-analysis';

// The picker copies every selected video here and never removes it.
const PICKER_CACHE_DIR = `${FileSystem.cacheDirectory}ImagePicker/`;

const deleteCopy = (uri: string) => {
  if (!uri.startsWith(PICKER_CACHE_DIR)) return;
  FileSystem.deleteAsync(uri, { idempotent: true }).catch((err) =>
    console.warn('Failed to delete video copy', err)
  );
};

type UseVideoUploadResult = {
  selectedVideo: SelectedVideo | null;
  uploadProgress: number;
  // Percentage analyzed, or null when the backend does it and progress is unknown
  analysisProgress: number | null;
  // Whether the picker is open or still copying the video
  isSelecting: boolean;
  isUploading: boolean;
  isProcessing: boolean;
  error: string | null;
  result: VideoProcessingResponse | null;
  handleSelectVideo: () => Promise<void>;
  handleAnalyze: () => void;
  handleCancel: () => void;
};

interface UseVideoUploadProps {
  apiBaseUrl: string;

  // Whether to analyze on this phone or on the backend
  mode: InferenceMode;
}

/**
 * Picks a video and analyzes it on this phone or on the backend.
 */
export const useVideoUpload = ({ apiBaseUrl, mode }: UseVideoUploadProps): UseVideoUploadResult => {
  const [selectedVideo, setSelectedVideo] = useState<SelectedVideo | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [analysisProgress, setAnalysisProgress] = useState<number | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VideoProcessingResponse | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const analysisRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      if (xhrRef.current) {
        xhrRef.current.abort();
        xhrRef.current = null;
      }
      analysisRef.current?.abort();
    };
  }, []);

  // Remove copies left from the last time the app was open.
  useEffect(() => deleteCopy(PICKER_CACHE_DIR), []);

  // Live monitoring needs the processing power more.
  useEffect(
    () =>
      useSessionStore.subscribe(({ isMonitoring }) => {
        if (!isMonitoring || !analysisRef.current) return;
        analysisRef.current.abort();
        setError('Analysis stopped because live monitoring started.');
      }),
    []
  );

  const normalizeVideoName = (name: string, mimeType?: string | null) => {
    const safeName = name.trim() || 'upload';
    const lower = safeName.toLowerCase();
    if (lower.endsWith('.mp4') || lower.endsWith('.mov')) {
      return safeName;
    }
    const base = safeName.replace(/\.[^/.]+$/, '');
    const extension = mimeType === 'video/quicktime' ? '.mov' : '.mp4';
    return `${base}${extension}`;
  };

  const normalizeVideoMimeType = (name: string, mimeType?: string | null) => {
    const lower = name.toLowerCase();
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.mp4')) return 'video/mp4';
    if (mimeType && mimeType.startsWith('video/')) return mimeType;
    return 'video/mp4';
  };

  const handleSelectVideo = async () => {
    setIsSelecting(true);
    try {
      await selectVideo();
    } catch (err) {
      console.error('Failed to select video:', err);
      setError('Could not open this video.');
    } finally {
      setIsSelecting(false);
    }
  };

  const selectVideo = async () => {
    setError(null);
    setResult(null);
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Permission Required', 'Please allow access to your media library.');
      return;
    }

    const selection = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      quality: 1,
      videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
    });

    if (selection.canceled || !selection.assets?.length) {
      return;
    }

    const asset = selection.assets[0];
    const fallbackName = asset.fileName ?? asset.uri.split('/').pop() ?? 'upload';
    const name = normalizeVideoName(fallbackName, asset.mimeType);
    const info = await FileSystem.getInfoAsync(asset.uri);
    const sizeBytes = asset.fileSize ?? (info.exists ? (info.size ?? 0) : 0);
    const durationMs = asset.duration ?? undefined;
    const mimeType = normalizeVideoMimeType(name, asset.mimeType);

    if (selectedVideo && selectedVideo.uri !== asset.uri) deleteCopy(selectedVideo.uri);
    setSelectedVideo({
      uri: asset.uri,
      name,
      sizeBytes,
      durationMs,
      mimeType,
    });
  };

  const logToInsights = (response: VideoProcessingResponse, videoName: string) => {
    sessionLogger.logUploadedVideo(response, videoName).catch((err) => {
      console.error('Failed to log uploaded video session:', err);
      Alert.alert(
        'Warning',
        'Video processed successfully but could not be saved to insights. You can still view the results above.'
      );
    });
  };

  const analyzeOnDevice = async (video: SelectedVideo) => {
    if (!DriverInference || analysisRef.current) return;
    if (useSessionStore.getState().isMonitoring) {
      setError('Stop live monitoring before analyzing a video.');
      return;
    }

    const controller = new AbortController();
    analysisRef.current = controller;
    setIsProcessing(true);
    setAnalysisProgress(0);
    setError(null);
    setResult(null);

    try {
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG);
      const response = await analyzeVideo(DriverInference, video.uri, {
        signal: controller.signal,
        onProgress: (percent) => {
          if (mountedRef.current) setAnalysisProgress(percent);
        },
      });
      if (!response) return;
      logToInsights(response, video.name);
      if (mountedRef.current) setResult(response);
    } catch (err) {
      console.error('Failed to analyze video:', err);
      if (mountedRef.current && !controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Could not analyze this video.');
      }
    } finally {
      analysisRef.current = null;
      void deactivateKeepAwake(KEEP_AWAKE_TAG);
      if (mountedRef.current) {
        setIsProcessing(false);
        setAnalysisProgress(null);
      }
    }
  };

  const handleCancel = () => {
    analysisRef.current?.abort();
    xhrRef.current?.abort();
  };

  const handleAnalyze = () => {
    if (!selectedVideo) return;
    if (mode === 'on-device') {
      void analyzeOnDevice(selectedVideo);
    } else {
      uploadToBackend(selectedVideo);
    }
  };

  const uploadToBackend = (video: SelectedVideo) => {
    if (!apiBaseUrl) {
      Alert.alert('Missing API URL', 'Configure your API base URL in Settings.');
      return;
    }

    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }

    setIsUploading(true);
    setIsProcessing(false);
    setUploadProgress(0);
    setError(null);
    setResult(null);

    const formData = new FormData();
    formData.append('video', {
      uri: video.uri,
      name: video.name,
      type: video.mimeType,
    } as unknown as Blob);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    const uploadUrl = `${apiBaseUrl}/driver-monitoring/process-video` + `?target_fps=10`;
    xhr.open('POST', uploadUrl);
    xhr.responseType = 'json';
    xhr.setRequestHeader('Accept', 'application/json');

    xhr.upload.onprogress = (event) => {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      if (!event.lengthComputable) return;
      const progress = Math.round((event.loaded / event.total) * 100);
      const clampedProgress = Math.min(100, Math.max(0, progress));
      setUploadProgress(clampedProgress);
      if (clampedProgress >= 100) {
        setIsUploading(false);
        setIsProcessing(true);
      }
    };

    xhr.upload.onload = () => {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setIsUploading(false);
      setIsProcessing(true);
    };

    xhr.onload = () => {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      xhrRef.current = null;
      setIsUploading(false);
      setIsProcessing(false);

      const responseBody = xhr.response ?? xhr.responseText;

      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed =
            typeof responseBody === 'string'
              ? (JSON.parse(responseBody) as VideoProcessingResponse)
              : (responseBody as VideoProcessingResponse);
          const trimmedFrames = parsed.frames?.map((frame) => ({
            timestamp: frame.timestamp,
            face_landmarks: frame.face_landmarks,
            object_detections: frame.object_detections,
            metrics: frame.metrics,
          }));
          setResult({ ...parsed, frames: trimmedFrames });

          logToInsights(parsed, video.name);
        } catch {
          setError('Upload succeeded but response could not be parsed.');
        }
      } else {
        try {
          const parsed =
            typeof responseBody === 'string'
              ? (JSON.parse(responseBody) as { detail?: string })
              : (responseBody as { detail?: string });
          setError(parsed.detail ?? 'Upload failed. Please try again.');
        } catch {
          setError('Upload failed. Please try again.');
        }
      }
    };

    xhr.onerror = () => {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      xhrRef.current = null;
      setIsUploading(false);
      setIsProcessing(false);
      setError('Upload failed. Please check your connection.');
    };

    xhr.onabort = () => {
      if (requestId !== requestIdRef.current) return;
      xhrRef.current = null;
      if (!mountedRef.current) return;
      setIsUploading(false);
      setIsProcessing(false);
    };

    xhr.send(formData);
  };

  return {
    selectedVideo,
    uploadProgress,
    analysisProgress,
    isSelecting,
    isUploading,
    isProcessing,
    error,
    result,
    handleSelectVideo,
    handleAnalyze,
    handleCancel,
  };
};
