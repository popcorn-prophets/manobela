# Deployment

```mermaid
flowchart LR

classDef transparent fill:none

subgraph Dev["Dev"]
  QA[Lint · Type · Test]
  QA --> Commit[Commit]
end
class Dev transparent

subgraph CI["CI"]
  Commit --> Actions[GH Actions]

  Actions --> BBE[Build Backend<br/>Docker]
  Actions --> BMW[Build Mobile<br/>EAS]
  Actions --> BWW[Build Web<br/>Next.js]

  BBE --> TBE[Test]
  BMW --> VMW[Validate]
  BWW --> VWW[Validate]
end
class CI transparent

subgraph CD["CD"]
  TBE --> Render[Render]

  VWW --> Vercel[Vercel<br/>Edge]

  VMW --> Stores[App / Play Store]
  VMW --> OTA[Expo OTA]
end
class CD transparent

subgraph Prod["Production"]
  Render --> API[Backend Live]
  Vercel --> Web[Website Live]
  Stores --> Mobile[iOS / Android]
  OTA --> Mobile
  TURN[TURN / STUN<br/>Metered.ca]
end
class Prod transparent
```

## Mobile release

1. Set `version` in `mobile/app.json` and merge it to `main`.
2. Tag that commit and push the tag, for example `git tag v1.1.0 && git push origin v1.1.0`.
3. The release workflow builds the APK on GitHub and attaches it to a draft release. Try it, then publish the release.

The build does not use EAS cloud builds. It needs the `EXPO_TOKEN` repository secret to get the signing key and build number from EAS.
