# Whisper voice input (Russian)

Local speech-to-text for DeepSeek Harness using a bundled **sherpa-onnx** Whisper
recognizer. It registers a new `speechToText` provider that supports **Russian**
and is selectable in the Experimental voice-input UI, plus a client module with
**live dictation** (types the transcript while you speak) and auto-submission of
dictated commands ending with «Действуй»/"Action".

## Use

With the bundle enabled, open the voice-input control in the composer, choose the
**Whisper** provider, and pick the **Russian** language hint. The first use
downloads the selected multilingual Whisper model plus a Silero VAD model;
recognition runs locally on the CPU.

## Model sizes

`config.modelSize` selects the pinned INT8 release:

- `tiny` ~104 MB, `base` ~161 MB, `small` ~375 MB,
- `turbo` ~1.0 GB (default; Whisper large-v3-turbo — near large-v3 accuracy with
  much faster decoding),
- `large-v3` ~1.8 GB (maximum accuracy, slowest on CPU).

Switching sizes keeps each download in the shared cache, so switching back is
instant. Hallucination loops (repeated phrases on noise) are collapsed before a
transcript is returned.

<details>
<summary>Provider details</summary>

- Recognizer: `sherpa-onnx-node` Whisper (`modelConfig.whisper` with
  encoder/decoder + tokens), CPU only.
- Languages: `auto`, `ru`, and a set of other Whisper-supported languages
  (`en`, `de`, `es`, `fr`, `it`, `pt`, `pl`, `tr`, `uk`, `be`, `kk`, ...).
- Model directory: set the provider `modelDirectory` to a folder containing the
  size-specific files, e.g. for `turbo`: `turbo-encoder.int8.onnx`,
  `turbo-decoder.int8.onnx`, `turbo-tokens.txt`; the default download uses the
  pinned `sherpa-onnx` release assets.
</details>

## Live dictation

Click the live microphone at the left of the composer tool row and speak: the
draft is typed continuously — every ~2 s the current phrase is re-recognized
(interim), and after ~0.7 s of silence the phrase is finalized. Finishing with
«Действуй» submits the command and keeps listening. Tuning via `localStorage`
(`dsh.live.interimEveryMs`, `dsh.live.silenceMs`, `dsh.live.minSegmentMs`,
`dsh.live.vadThreshold`).

## «Действуй» trigger

Dictate a command and finish with «Действуй» (or "Action"). The transcript is
submitted automatically without the trigger word. Typing the word never
triggers; dictating only the trigger word fills the draft with
`No command defined`. Override the words with
`localStorage.setItem('dsh.voiceTrigger.words', 'действуй, action, исполняй')`.

## Limitations

- CPU only; INT8 weights occupy from ~104 MB (`tiny`) to ~1.8 GB (`large-v3`)
  plus the runtime and VAD.
- `large-v3` transcribes slowly on CPU; `turbo` is the recommended default.
- Electron platform signing and microphone permission are still required for
  voice capture in the packaged Desktop app.
