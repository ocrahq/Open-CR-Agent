---
"@open-cr-agent/runtime-opencode": patch
---

### Security

- Use the bundled OpenCode model catalog by default, including offline definitions for the OpenAI and Anthropic presets; opt in to online refresh with `OCRA_OPENCODE_MODEL_CATALOG=on` ([#884](https://github.com/ocrahq/Open-CR-Agent/pull/884)).
