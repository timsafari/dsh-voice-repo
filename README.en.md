# Whisper voice input (Russian) — a DeepSeek Harness plugin

Local speech recognition for [DeepSeek Harness](https://deepseek.com) powered by
**sherpa-onnx Whisper**: live dictation that types the transcript into the composer
**while you speak**, plus a voice action trigger — say **«Действуй» ("Action")** and
the dictated command submits itself.

Other languages: [Русский](README.md) · [简体中文](README.zh.md)

> Fully local: recognition runs on your CPU, no audio ever leaves the machine.

## Features

- **Live dictation** — its own microphone button at the left of the composer tool row:
  the draft updates while you talk (interims every ~2 s), phrases finalize on a
  ~0.7 s pause.
- **Voice action trigger** — finish a phrase with a trigger word (`действуй` /
  `action`) and it is stripped and the remaining text submits automatically. Keep
  talking to dictate several commands in one session.
- **A `whisper-local` speech-to-text provider** for the shipped voice-input UI
  (alongside the bundled SenseVoice), with language hints: `auto`, `ru`, `en`, `de`,
  `es`, `fr`, `it`, `pt`, `pl`, `tr`, `uk`, `be`, `kk`, `zh`, `ja`, `ko`, `ar`.
- **Five model sizes** (~104 MB to ~1.8 GB) downloaded once and verified by SHA-256.
- **Loop suppression** — Whisper's classic repeated-phrase hallucination artifacts are
  collapsed before the transcript returns.
- Plugin UI and metadata: English, Russian, 简体中文.

## Install

Requirements: **DeepSeek Harness Desktop** (developed against 0.2.2-rc.5); macOS
Apple Silicon verified, Windows x64 and Linux should work through `sherpa-onnx-node`
but are unverified. Node.js and pnpm are only needed to build from source.

### Option 1 — from npm (recommended)

1. In DSH open **Plugins → Add plugin** and enter the package name:

   ```
   @timsafari/dsh-whisper-voice-input
   ```

   or in a terminal: `dsh plugin add @timsafari/dsh-whisper-voice-input`.

2. If the installer asks to run build scripts, approve: the `prepare` script builds
   `lib/` with esbuild. The provider row with the model cache path is attached
   automatically from the package's `cordis.patch.yml`.
3. Restart DSH. In the voice-input picker choose the **Whisper** provider and the
   language hint (Russian by default). The first recording downloads the selected
   model (see the table below) and verifies its hashes; everything after that is
   offline.

### Option 2 — via the Discover catalog (market index)

1. **Plugins → Experimental plugins** → enable **Custom plugin indexes**.
2. **Discover** tab → **Add index source** → add the URL:
   `https://raw.githubusercontent.com/timsafari/dsh-voice-repo/main/plugin-market.json`
3. Click **Install** on the «Whisper voice input (Russian)» card.

### Option 3 — from source (development)

1. Clone and build:

   ```bash
   git clone <repository-url> whisper-voice
   cd whisper-voice
   pnpm install
   pnpm run build        # esbuild: src/index.ts and src/worker.ts → lib/
   pnpm test             # 21 smoke scenarios for the client module (no browser)
   ```

2. Attach the bundle to your DSH profile. In the profile's `package.json`
   (e.g. `~/.dsh/profiles/desktop/package.json`):

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": [
           "…",
           "@timsafari/dsh-whisper-voice-input"
         ]
       }
     },
     "dependencies": {
       "@timsafari/dsh-whisper-voice-input": "link:/absolute/path/to/whisper-voice"
     }
   }
   ```

3. Add the plugin row to the profile's `cordis.patch.yml` (the model cache root):

   ```yaml
   - insert:
       - id: speech-to-text-whisper
         name: '@timsafari/dsh-whisper-voice-input'
         config:
           dataRoot: !!js dshHomePath('speech-to-text', 'whisper')
   ```

4. Restart DSH. In the voice-input picker choose the **Whisper** provider and the
   language hint (Russian by default). The first recording downloads the selected
   model (see the table below) and verifies its hashes; everything after that is
   offline.

## Model sizes

`modelSize` in the plugin row config (Plugins → bundle config):

| modelSize | download | accuracy / latency |
|---|---|---|
| `tiny` | ~104 MB | quick tests, slow machines |
| `base` | ~161 MB | light dictation |
| `small` | ~375 MB | good balance |
| `turbo` *(default)* | ~1.0 GB | near large-v3 accuracy with roughly 6× faster decoding |
| `large-v3` | ~1.8 GB | maximum accuracy, slowest |

Sizes switch on the fly: each one keeps its own cache entry, so switching back is
instant. The default lives in `src/config.ts` and can be overridden per plugin row.

## Live dictation

- Click the microphone button at the **left of the composer tool row** and just speak.
- The transcript types into the draft **while you talk**: every ~2 s the current
  phrase re-recognizes, and after ~0.7 s of silence the phrase finalizes and stays.
- Click again (or leave the session) to stop; the open phrase finalizes and the
  microphone is released.
- The session keeps listening after each submitted command.
- While live dictation is active it owns the draft: pre-existing reference chips are
  replaced by plain text. The shipped one-shot microphone keeps working as before.

Tuning via `localStorage` (defaults in parentheses):

| key | meaning | default |
|---|---|---|
| `dsh.live.interimEveryMs` | interim refresh interval | 2000 |
| `dsh.live.silenceMs` | silence that closes a phrase | 700 |
| `dsh.live.minSegmentMs` | minimum recognized phrase length | 600 |
| `dsh.live.vadThreshold` | speech energy threshold | 0.015 |

## The «Действуй» trigger

The client module watches the composer draft. When one bulk insertion (a voice
transcript or a paste) ends with a trigger word — `действуй` or `action`,
case-insensitive, trailing punctuation tolerated — the word is stripped and the
remaining text **submits as a chat message**:

- "Открой настройки, действуй" → sends «Открой настройки».
- Typing the word by hand never triggers; only a bulk insertion does.
- Dictating only the trigger word puts `No command defined` into the draft.
- Custom word list:
  `localStorage.setItem('dsh.voiceTrigger.words', 'действуй, action, исполняй')`.

## Configuration

Key plugin row config fields (the full annotated list is in `src/config.ts`):

| field | meaning |
|---|---|
| `dataRoot` | model cache directory (default `~/.dsh/speech-to-text/whisper`) |
| `modelSize` | `tiny` · `base` · `small` · `turbo` · `large-v3` |
| `modelDirectory` | pre-staged directory for one size (skips downloading) |
| `vadModelPath` | your own Silero VAD ONNX file |
| `threads` | CPU inference threads (default 4) |
| `segmentSeconds` | maximum single transcription segment (default 30 s) |
| `vadThreshold` / `minSpeechSeconds` / `minSilenceSeconds` | VAD segmentation tuning |
| `inferenceTimeoutMs` | per-inference deadline (default 120 000) |

## Development

```
src/            host half: the speech-to-text provider, sherpa-onnx worker, model downloads
client.js       client module (one CJS factory file: live dictation + trigger)
runtime/        assets.json — pinned model releases with SHA-256 hashes
locale/         plugin metadata for the plugin manager
docs/           architecture notes
tests/          client-module smoke tests (node tests/smoke-client.cjs)
```

- Build: `pnpm run build` (esbuild, ESM, dependencies stay external).
- Tests: `pnpm test` — 21 scenarios covering slot registration, WAV encoding,
  dictation VAD logic, the trigger, and repetition cleanup, with no browser or models.
- The client module must remain **one CJS file** with a
  `window.__ModuleLoader__.load({id, factory})` factory — a DSH loader constraint.

- Publishing to the plugin library (Discover): see [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Limitations

- CPU only (INT8). Windows ARM64 and Linux musl are unverified.
- The packaged Desktop app still requires microphone permission and code signing.
- First preparation downloads the model size chosen above.

## License

[MIT](LICENSE). Whisper models — OpenAI (sherpa-onnx release), sherpa-onnx —
Apache-2.0, Silero VAD — MIT. See the end of the LICENSE file for links.
