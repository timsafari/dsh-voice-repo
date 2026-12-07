/** CPU Whisper (sherpa-onnx) inference and Silero segmentation, confined to the recognition process. */
import { createRequire } from 'node:module'
import type { Transcript } from '@deepseek-ai/dsh-experimental-speech-to-text/types'
import type { Config } from './config.ts'
import { validateInput } from './input.ts'

/** Verified files and validated inference settings sent by the Host. */
export interface InferenceConfig extends Config {
  readonly encoder: string
  readonly decoder: string
  readonly tokens: string
  readonly vad: string
}

interface Stream { acceptWaveform(audio: { samples: Float32Array; sampleRate: number }): void }
interface Recognizer {
  createStream(): Stream
  setConfig(config: object): void
  decode(stream: Stream): void
  getResult(stream: Stream): { text: string }
}
interface Detector {
  acceptWaveform(samples: Float32Array): void
  isEmpty(): boolean
  front(externalBuffer: false): { start: number; samples: Float32Array }
  pop(): void
  reset(): void
  flush(): void
}
interface Sherpa {
  OfflineRecognizer: new (config: object) => Recognizer
  Vad: new (config: object, bufferSeconds: number) => Detector
}

function sameWords(words: readonly string[], first: number, second: number, size: number): boolean {
  for (let index = 0; index < size; index++) {
    if (words[first + index].toLowerCase() !== words[second + index].toLowerCase()) return false
  }
  return true
}

/**
 * Collapse the consecutive-identical n-gram loops Whisper emits on noise or silence;
 * three or more repeats of a 1-4 word phrase become one, natural speech keeps its repetitions.
 */
function collapseRepetition(text: string): string {
  const words = text.split(/\s+/u).filter(Boolean)
  let start = 0
  while (start < words.length) {
    let collapsed = false
    for (let size = 1; size <= 4 && !collapsed; size++) {
      if (start + 2 * size > words.length) break
      let run = 1
      while (start + (run + 1) * size <= words.length && sameWords(words, start, start + run * size, size)) run++
      if (run >= 3) {
        words.splice(start + size, (run - 1) * size)
        collapsed = true
      }
    }
    if (!collapsed) start++
  }
  return words.join(' ')
}

/**
 * Load one native Whisper model pair; every recording resets VAD and updates its language hint.
 * @param config - verified ONNX paths and explicit CPU/VAD limits.
 * @returns synchronous inference confined to its dedicated process.
 */
export function createTranscriber(config: InferenceConfig): (audio: Uint8Array, language: string) => Transcript {
  // sherpa-onnx-node ships with DSH; resolve it locally, from a shipped package, or by DSH_INSTALL_DIR.
  function loadSherpa(): Sherpa {
    try { return createRequire(import.meta.url)('sherpa-onnx-node') as Sherpa } catch {}
    try {
      const dshRequire = createRequire(import.meta.resolve('@deepseek-ai/dsh-experimental-speech-to-text'))
      return dshRequire('sherpa-onnx-node') as Sherpa
    } catch {}
    const dir = process.env.DSH_INSTALL_DIR
    if (dir) {
      const dshRequire = createRequire(dir + '/package.json')
      return dshRequire('sherpa-onnx-node') as Sherpa
    }
    throw new Error('Unable to resolve sherpa-onnx-node')
  }
  const sherpa = loadSherpa()
  const nativeConfig = {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { whisper: { encoder: config.encoder, decoder: config.decoder, language: 'auto', task: 'transcribe' },
      tokens: config.tokens, numThreads: config.threads, provider: 'cpu', debug: 0 },
  }
  const recognizer = new sherpa.OfflineRecognizer(nativeConfig)
  const detector = new sherpa.Vad({
    sileroVad: { model: config.vad, threshold: config.vadThreshold, minSilenceDuration: config.minSilenceSeconds,
      minSpeechDuration: config.minSpeechSeconds, maxSpeechDuration: config.segmentSeconds, windowSize: 512 },
    sampleRate: 16000, numThreads: config.threads, provider: 'cpu', debug: 0,
  }, config.segmentSeconds + config.minSilenceSeconds + 1)
  return (audio, language) => {
    const audioSeconds = validateInput(audio, language, config.maxAudioBytes)
    const pcm = new DataView(audio.buffer, audio.byteOffset + 44, audio.byteLength - 44)
    const samples = Float32Array.from({ length: pcm.byteLength / 2 }, (_, i) => pcm.getInt16(i * 2, true) / 32768)
    nativeConfig.modelConfig.whisper.language = language
    recognizer.setConfig(nativeConfig)
    detector.reset()
    const started = performance.now(), texts: string[] = []
    // Silero cannot back-date the first segment of a cold detector, so it reports a start index
    // several frames after speech actually began; restore that dropped onset from the recording.
    const onsetPadding = Math.round(config.vadOnsetPaddingSeconds * 16000)
    let isFirstSegment = true
    const drain = (): void => {
      while (!detector.isEmpty()) {
        // Electron's V8 memory cage requires copied native buffers, including VAD output.
        const segment = detector.front(false)
        let speech = segment.samples
        if (isFirstSegment) {
          isFirstSegment = false
          const from = Math.max(0, segment.start - onsetPadding)
          if (from < segment.start) {
            const restored = new Float32Array(segment.start - from + speech.length)
            restored.set(samples.subarray(from, segment.start))
            restored.set(speech, segment.start - from)
            speech = restored
          }
        }
        const stream = recognizer.createStream()
        stream.acceptWaveform({ sampleRate: 16000, samples: speech })
        recognizer.decode(stream)
        texts.push(collapseRepetition(recognizer.getResult(stream).text.trim()))
        detector.pop()
      }
    }
    for (let offset = 0; offset < samples.length; offset += 512) {
      detector.acceptWaveform(samples.subarray(offset, offset + 512))
      drain()
    }
    detector.flush(); drain()
    return { text: texts.filter(Boolean).join(' ').trim(), audioSeconds, inferenceSeconds: (performance.now() - started) / 1000 }
  }
}
