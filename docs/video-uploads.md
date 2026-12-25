# Video Uploads

Videos are analyzed on the phone or on the backend, depending on the `inferenceMode` setting. Both return the same format.

| | On-device | Backend |
| --- | --- | --- |
| Formats | MP4 or MOV the phone can decode | MP4, MOV |
| Maximum length | 5 minutes | 5 minutes |
| Maximum size | None | 100 MB |

On-device analysis can't run during live monitoring.

## Basic Flow

```mermaid
graph TD
    Select[Select Video] --> Mode{inferenceMode}

    Mode -->|on-device| Local[Analyze on phone]
    Mode -->|webrtc| Uploading[Upload] --> Process[Analyze on backend]

    Local --> Results[Metrics]
    Process --> Results

    Results --> DB[(SQLite<br/>Upload Session)]
    Results --> Playback[Playback + Overlay]
```
