---
"@open-cr-agent/runtime-opencode": patch
---

Avoid prompting a finished OpenCode session again when the SDK cannot read its messages. Recover findings and usage with one more read and report a non-retryable error.
