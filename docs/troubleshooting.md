# Troubleshooting

## Connection fails

These apply to WebRTC mode. On-device mode does not use the backend.

- Verify EXPO_PUBLIC_WS_BASE points to the backend.
- Ensure the backend is running and reachable from the device.
- Check METERED_DOMAIN and METERED_CREDENTIALS_API_KEY.
- Confirm /ice-servers returns valid servers.

## Video can't be analyzed on the phone

- Some phones can't decode some formats, such as 10-bit HDR video. Turn off On-Device Processing to use the backend.

## Model load errors

- Ensure backend/assets/models contains face_landmarker.task and yolov8n.onnx.
- Verify the files are readable in the container or runtime environment.
