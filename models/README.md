# `models/`

Local model weights live here. **Nothing in this directory is committed** except this file.

```bash
pnpm fetch:whisper-model
```

That downloads `ggml-base.en.bin` (~148 MB) and verifies its SHA-256 before installing it.
`docker-compose.yml` bind-mounts this directory into the `whisper` service at `/models:ro`,
so the download script and the container agree on the path without a named volume in between.

| file | size | used by |
| --- | --- | --- |
| `ggml-base.en.bin` | 147,964,211 bytes | `whisper` service, when `ASR_ADAPTER=whisper` |

Source: `huggingface.co/ggerganov/whisper.cpp`. Note the org — the whisper.cpp **code** and
its Docker images moved to `ggml-org`, but the Hugging Face **weights** repo is still
`ggerganov`. Neither should be "tidied" into the other.

## English only

`ggml-base.en.bin` is an English-only checkpoint, and that is a property of the weights, not a
configuration choice. Given Hindi or Tamil speech it does not error — it produces confident
English-looking words, which is worse than an error because it reaches a doctor looking like a
transcript.

So `src/adapters/asr/whisper.ts` refuses every locale but `en`, and the kiosk draws no
microphone for hi/bn/mr/ta/te at all: **voice is English-only today, every language types, and
no language gets a silently-degraded transcript.**

Dropping the multilingual `ggml-base.bin` in here and pointing the service at it is not a
supported change. Base-size multilingual accuracy on Indian-language clinical speech is not
something this project has measured, and shipping it unmeasured is the same mistake with a
different filename. The per-language gate is `asrLanguages()` in `src/adapters/registry.ts`.

## Not needed for a demo

`ASR_ADAPTER=mock` is the default and needs no weights. This directory only matters when a
deployment wants a working microphone on the premises.
