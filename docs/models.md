# Models and assets

## Backend model files

- Face landmark model: backend/assets/models/face_landmarker.task
- Object detection model: backend/assets/models/yolov8n.onnx

## Mobile model files

Bundled with the Android app from mobile/modules/driver-inference/android/src/main/assets:

- Face landmark model: face_landmarker.task
- Phone detection model: efficientdet_lite0.tflite

## Export scripts

- backend/scripts/export_yolo_onnx.py

## Notes

The backend loads these files at runtime. Ensure they are present in the backend/assets/models folder.
