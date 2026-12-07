// Smoke test for the client module: fake React, fake clock, fake slot runtime, fake speech remote.
// Part 1 drives the draft watcher exactly like before. Part 2 drives the live dictation
// engine (createLiveSession) with synthetic speech/silence chunks and a fake transcriber.
'use strict'
const state = { effect: undefined, exports: undefined, draftState: undefined, now: 1_000_000 }

const realDateNow = Date.now
Date.now = () => state.now

const React = {
  useEffect(callback) { state.effect = callback },
  // Real useRef persists across renders; keep one shared cell for this single-ref component.
  useRef(value) { return (React.__ref ??= { current: value }) },
}

const calls = []
const inputActions = {
  setDraft(text) { calls.push(['setDraft', text]) },
  submit() { calls.push(['submit']) },
}

let overrideWords = null
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      state.exports = definition.factory((name) => {
        if (name === 'react') return React
        throw new Error('unexpected require: ' + name)
      })
    },
  },
  localStorage: { getItem(name) { return name === 'dsh.voiceTrigger.words' ? overrideWords : null } },
  btoa(value) { return Buffer.from(value, 'binary').toString('base64') },
}

require('../client.js')

const test = state.exports.__test
if (!test) throw new Error('__test surface missing')

const registrations = []
const registeredLocale = []
const ctx = {
  effect(fn) { registeredLocale.push(fn()) },
  inject(names, fn) { fn({ effect(cb) { cb() }, remote: { speech: { __fakeRemote: true } } }) },
  slots: {
    inject(slotName, factory) { registrations.push({ slotName, registration: factory() }) },
    register(options, component) { return { options, component } },
  },
  locale: { register(ns, dicts) { registeredLocale.push({ ns, dicts }); return () => {} } },
}
state.exports.apply(ctx)

const failures = []
function expect(label, actual, wanted) {
  const ok = actual === wanted
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + label + ' -> ' + actual)
  if (!ok) failures.push(label)
}

// ---------- Part 0: registrations ----------
const dockRegs = registrations.filter((item) => item.slotName === 'conversation.composer.dock')
expect('dock registrations', dockRegs.map((item) => item.registration.options.id).sort().join(','), 'live-dictation-status,voice-action-trigger')
const leftRegs = registrations.filter((item) => item.slotName === 'conversation.input.left')
expect('mic registration', leftRegs.map((item) => item.registration.options.id).join(','), 'live-dictation-mic')
expect('locale namespaces', registeredLocale.some((item) => item && item.dicts && item.dicts.en && item.dicts.en['live.title'] !== undefined), true)

// ---------- Part 1: encodeWave ----------
{
  const samples = new Float32Array([0, 0.5, -0.5, 1])
  const wav = test.encodeWave(samples)
  const view = new DataView(wav.buffer)
  const tag = (at) => String.fromCharCode(wav[at], wav[at + 1], wav[at + 2], wav[at + 3])
  expect('wav riff', tag(0), 'RIFF')
  expect('wav wave', tag(8), 'WAVE')
  expect('wav rate', view.getUint32(24, true), 16000)
  expect('wav data size', view.getUint32(40, true), 8)
  expect('wav pcm16 sample', view.getInt16(44 + 2, true), Math.round(0.5 * 32767))
}

// ---------- Part 2: live session engine ----------
;(async function main() {
function makeDeps(overrides) {
  const deps = {
    settings: test.liveSettings(),
    limits: { maxDurationSeconds: 120 },
    transcriptions: [], // one entry per request: {samples, kind}
    transcribeResults: [],
    drafts: [],
    submitted: 0,
    released: 0,
    active: [],
    transcribe(encoded) {
      const header = Buffer.from(encoded, 'base64')
      const samples = (header.length - 44) / 2
      const text = this.transcribeResults.length > 0
        ? this.transcribeResults.shift() : 'звук ' + samples
      this.transcriptions.push({ samples, text })
      return Promise.resolve({ text })
    },
    getDraft() { return this.draftNow ?? '' },
    setDraft(text) { this.drafts.push(text); this.draftNow = text },
    submit() { this.submitted += 1; this.draftNow = '' },
    notify() {},
    setActive(value) { this.active.push(value); test.setLiveActive(value) },
    format(key) { return key === 'live.noCommand' ? 'No command defined' : key },
    release() { this.released += 1 },
  }
  return Object.assign(deps, overrides)
}

const RATE = 16000
function chunkOf(seconds, level) {
  const samples = new Float32Array(Math.round(seconds * RATE))
  if (level > 0) for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 7) * level
  return samples
}

async function scenario(name, run) {
  const outcome = await run()
  expect(name, outcome, true)
}

await scenario('interim types while speaking', async () => {
  const deps = makeDeps({ transcribeResults: ['открой ф'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.6, 0.3))
  await session.interimTick() && null
  await new Promise((resolve) => setImmediate(resolve))
  return deps.drafts.some((text) => text === 'открой ф') && deps.transcriptions[0].samples === Math.round(1.6 * RATE)
})

await scenario('interim types even when the energy detector misses speech', async () => {
  const deps = makeDeps({ transcribeResults: ['тихая речь'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(2.0, 0.0)) // below-threshold audio: VAD never fires
  await session.interimTick() && null
  await new Promise((resolve) => setImmediate(resolve))
  return deps.drafts.some((text) => text === 'тихая речь') && deps.transcriptions[0].samples === Math.round(2.0 * RATE)
})

await scenario('stop flushes the whole open buffer when VAD missed speech', async () => {
  const deps = makeDeps({ transcribeResults: ['тихая фраза целиком'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(2.0, 0.0))
  await new Promise((resolve) => setImmediate(resolve))
  await session.stop()
  const finalCall = deps.transcriptions[deps.transcriptions.length - 1]
  return finalCall.text === 'тихая фраза целиком' && finalCall.samples === Math.round(2.0 * RATE)
    && deps.draftNow === 'тихая фраза целиком' && deps.released === 1
})

await scenario('silence closes a phrase and finalizes it', async () => {
  const deps = makeDeps({ transcribeResults: ['открой настройки'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.2, 0.3)) // speech
  session.onChunk(chunkOf(0.8, 0.0)) // silence → close
  await new Promise((resolve) => setImmediate(resolve))
  const finalCall = deps.transcriptions[deps.transcriptions.length - 1]
  // The closing segment keeps the speech plus a 200 ms padding tail.
  return finalCall.samples === Math.round(1.2 * RATE) + Math.round(0.2 * RATE) && deps.draftNow === 'открой настройки'
})

await scenario('silence alone never finalizes a phrase', async () => {
  const deps = makeDeps()
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(0.8, 0.0)) // pure silence below the VAD threshold
  await new Promise((resolve) => setImmediate(resolve))
  return deps.transcriptions.length === 0 && (deps.draftNow ?? '') === ''
})

await scenario('trailing Действуй submits the command and resets', async () => {
  const deps = makeDeps({ transcribeResults: ['Открой настройки, действуй'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.5, 0.3))
  session.onChunk(chunkOf(0.8, 0.0))
  await new Promise((resolve) => setImmediate(resolve))
  return deps.drafts.includes('Открой настройки') && deps.submitted === 1
    && deps.draftNow === '' && test.isLiveActive() === true
})

await scenario('lone trigger word prints No command defined', async () => {
  const deps = makeDeps({ transcribeResults: ['действуй.'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(0.8, 0.3))
  session.onChunk(chunkOf(0.8, 0.0))
  await new Promise((resolve) => setImmediate(resolve))
  return deps.drafts.includes('No command defined') && deps.submitted === 1
})

await scenario('stop flushes the open phrase and releases capture', async () => {
  const deps = makeDeps({ transcribeResults: ['закрой файл'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.0, 0.3))
  const stopped = session.stop()
  await stopped
  return deps.transcriptions.some((call) => call.text === 'закрой файл')
    && deps.draftNow === 'закрой файл' && deps.released === 1 && deps.active.join(',') === 'true,false'
    && test.isLiveActive() === false
})

await scenario('session keeps listening after a submitted command', async () => {
  const deps = makeDeps({ transcribeResults: ['погода, действуй', 'и открой терминал'] })
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.0, 0.3))
  session.onChunk(chunkOf(0.8, 0.0)) // → submits 'погода', resets baseline
  await new Promise((resolve) => setImmediate(resolve))
  session.onChunk(chunkOf(1.0, 0.3)) // next command
  session.onChunk(chunkOf(0.8, 0.0))
  await new Promise((resolve) => setImmediate(resolve))
  return deps.submitted === 1 && deps.draftNow === 'и открой терминал'
})

await scenario('custom trigger word list applies to the engine', async () => {
  overrideWords = 'исполняй'
  try {
    const deps = makeDeps({ transcribeResults: ['проверь почту, исполняй'] })
    const session = test.createLiveSession(deps)
    session.start()
    session.onChunk(chunkOf(1.2, 0.3))
    session.onChunk(chunkOf(0.8, 0.0))
    await new Promise((resolve) => setImmediate(resolve))
    return deps.drafts.includes('проверь почту') && deps.submitted === 1
  } finally { overrideWords = null }
})

await scenario('transcription failure surfaces and stops the session', async () => {
  const deps = makeDeps()
  deps.transcribe = () => Promise.reject(new Error('model missing'))
  const session = test.createLiveSession(deps)
  session.start()
  session.onChunk(chunkOf(1.0, 0.3))
  session.onChunk(chunkOf(0.8, 0.0))
  await new Promise((resolve) => setImmediate(resolve))
  await session.stop()
  return deps.released === 1 && test.isLiveActive() === false
})

// ---------- Part 3: draft watcher (unchanged scenarios, still enforced) ----------
let rev = 1
let draftNow = ''
function render(draftText, phase = 'plain', occurrences = []) {
  state.draftState = { draft: draftText, draftRev: rev++, phase, occurrences }
  calls.length = 0
  const dock = dockRegs.find((item) => item.registration.options.id === 'voice-action-trigger').registration
  const rendered = dock.component({ inputActions, useInput: (selector) => selector(state.draftState) })
  if (rendered !== null) throw new Error('watcher must render null')
  state.effect()
  return calls.map((call) => call.join(': ')).join(' | ') || '(no action)'
}
function dictateWatcher(text) {
  const before = draftNow
  const outcome = render(before + text)
  if (calls.some((call) => call[0] === 'submit')) draftNow = ''
  else if (calls.some((call) => call[0] === 'setDraft')) draftNow = calls.find((call) => call[0] === 'setDraft')[1]
  else draftNow = before + text
  return outcome
}

expect('watcher: voice + Действуй → strip and send', dictateWatcher('Открой настройки, действуй'), 'setDraft: Открой настройки | submit')
expect('watcher: typed trigger stays inert', render('Погода сегодня действу'), '(no action)')

if (failures.length > 0) {
  console.error('FAILURES: ' + failures.join(', '))
  process.exit(1)
}
console.log('\nAll live dictation + trigger scenarios passed.')
})()
