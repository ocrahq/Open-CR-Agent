---
"@open-cr-agent/cli": patch
---

### Security

- Disable Codex analytics, feedback uploads, OpenTelemetry exports and startup update checks during ocra runs, and reject model endpoint redirects in the direct runtime and evaluation judge ([#885](https://github.com/ocrahq/Open-CR-Agent/pull/885)).
