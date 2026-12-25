# Mobile app settings

## Settings

- apiBaseUrl: API base URL.
- wsBaseUrl: WebSocket base URL.
- inferenceMode: where video is analyzed, `on-device` (default) or `webrtc`. Android only; iOS always uses `webrtc`.
- enableSpeechAlerts: toggle speech alerts.
- enableHapticAlerts: toggle haptic alerts.
- enableSessionLogging: toggle session logging.
- enableAutoCoordination: toggle auto coordination.

## Validation

The app validates API URLs for http/https and WebSocket URLs for ws/wss.
