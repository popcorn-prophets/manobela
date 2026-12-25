import { useEffect, useRef, useState } from 'react';
import { mediaDevices, MediaStream } from 'react-native-webrtc';
import { Constraints } from 'react-native-webrtc/lib/typescript/getUserMedia';
import { DriverInference } from '@/modules/driver-inference';

interface UseCameraReturn {
  localStream: MediaStream | null;
}

/**
 * Initializes the front-facing camera and exposes a MediaStream.
 *
 * @param enabled Holds the camera while true and releases it when it turns false.
 */
export function useCamera(enabled: boolean): UseCameraReturn {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!enabled) return;

    let active = true;

    async function initCamera() {
      try {
        // Only one of WebRTC and the on-device module can hold the camera.
        await DriverInference?.release();
        if (!active) return;

        // Constraints for camera
        const constraints: Constraints = {
          audio: false, // no audio
          video: {
            facingMode: 'user', // front camera
            width: { ideal: 480, max: 640 },
            height: { ideal: 320, max: 480 },
            frameRate: { ideal: 15, max: 24 },
          },
        };

        const stream = await mediaDevices.getUserMedia(constraints);

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        setLocalStream(stream);
      } catch (err) {
        console.error('Failed to get camera', err);
      }
    }

    initCamera();

    // Stop all tracks when the component unmounts or the camera is no longer needed
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setLocalStream(null);
    };
  }, [enabled]);

  return { localStream };
}
