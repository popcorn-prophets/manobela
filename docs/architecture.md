# Architecture

## System overview

Manobela is a driver monitoring system with two primary components:

- Mobile app: Expo React Native app that captures camera video, shows results, and can analyze video itself on Android.
- Backend: FastAPI service that handles WebRTC signaling and video processing.

Note: the Website is just Next.js marketing and download site.

## Processing modes

The `inferenceMode` setting decides where live and uploaded videos are analyzed. Alerts, overlays, and logging work the same in both modes.

| | On-device | WebRTC |
| --- | --- | --- |
| Platforms | Android | Android, iOS |
| Needs a connection | No | Yes |
| Models run in | `mobile/modules/driver-inference` | `backend/app/services` |
| Metrics run in | `mobile/services/inference` | `backend/app/services/metrics` |

```mermaid
graph LR
    C[Camera or video] --> S{inferenceMode}
    S -->|on-device| N[Native module<br/>MediaPipe] --> E[Metrics<br/>TypeScript]
    S -->|webrtc| B[Backend<br/>FastAPI]
    E --> U[Overlays, alerts, logs]
    B --> U
```

## On-device flow

1. The native module opens the camera and runs face landmarks and phone detection.
2. It sends landmarks and detections to TypeScript, which computes the metrics.
3. The app renders overlays and alerts in real time.

The module owns the camera, so monitoring continues while another tab is open.

## WebRTC flow

1. The mobile app opens a WebRTC connection to the backend.
2. The backend receives video frames and runs face landmarks and object detection.
3. The backend sends inference data and alerts back over a data channel.
4. The mobile app renders overlays and alerts in real time.

```mermaid
sequenceDiagram
    participant M as Mobile App
    participant B as Backend
    M->>B: WebSocket signaling
    M->>B: WebRTC video stream
    B->>B: Process frames<br/>(face detection, objects)
    B->>M: Data channel<br/>(metrics, alerts)
    M->>M: Render
```
