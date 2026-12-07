/** Voice input: live dictation that types the transcript while you speak, plus the «Действуй» action trigger. */
window.__ModuleLoader__.load({
  id: '@timsafari/dsh-whisper-voice-input',
  factory(require) {
    const React = require('react');
    const { useEffect, useRef, useState } = React;

    const NS = 'dsh-whisper-voice-input';
    const LOCALE = {
      en: {
        'live.title': 'Live voice input (types while you speak)',
        'live.stop': 'Stop live dictation',
        'live.listening': 'Listening — speak your command, finish with «Действуй»',
        'live.thinking': 'Transcribing…',
        'live.notReady': 'The speech model is not prepared yet — open the voice bundle details once to prepare it',
        'live.capture': 'Microphone is unavailable: {message}',
        'live.noCommand': 'No command defined',
      },
      ru: {
        'live.title': 'Живой голосовой ввод (печатает, пока вы говорите)',
        'live.stop': 'Остановить живую диктовку',
        'live.listening': 'Слушаю — продиктуйте команду и скажите «Действуй»',
        'live.thinking': 'Распознаю…',
        'live.notReady': 'Модель распознавания ещё не подготовлена — откройте детали бандла голосового ввода один раз для подготовки',
        'live.capture': 'Микрофон недоступен: {message}',
        'live.noCommand': 'No command defined',
      },
    };

    // Trigger words matched case-insensitively as the last word of one bulk text insertion.
    // Override in the browser console without editing this file:
    //   localStorage.setItem('dsh.voiceTrigger.words', 'действуй, action, исполняй')
    const DEFAULT_TRIGGER_WORDS = ['действуй', 'action'];
    /** One draft revision must add at least this many characters to count as a bulk insertion. */
    const BULK_INSERTION_CHARS = 6;
    /** Minimum quiet time since the previous draft revision; a voice insertion always follows
     * a recording pause, while typing and autocorrect land within a keystroke of the last edit. */
    const MIN_INSERTION_GAP_MS = 600;
    /** Punctuation and quoting tolerated after the trigger word. */
    const TRIGGER_TAIL = '[.,!?…:;)}\\]»"\'“”-]*\\s*$';
    /** Separators tolerated between the command text and the trigger word. */
    const TRIGGER_LEAD = '[\\s,;:—–-]';

    /** Live dictation tuning; every value is overridable via localStorage. */
    const LIVE_DEFAULTS = {
      interimEveryMs: 2000,
      silenceMs: 700,
      minSegmentMs: 600,
      vadThreshold: 0.015,
      /** Longest open-segment window re-transcribed for interim display. */
      interimWindowSeconds: 30,
    };

    const SAMPLE_RATE = 16000;

    function readOverride(name, fallback, parse) {
      try {
        const raw = window.localStorage.getItem(name);
        if (raw === null) return fallback;
        const value = parse(raw);
        return Number.isFinite(value) && value > 0 ? value : fallback;
      } catch (_error) { return fallback; }
    }

    function liveSettings() {
      return {
        interimEveryMs: readOverride('dsh.live.interimEveryMs', LIVE_DEFAULTS.interimEveryMs, Number),
        silenceMs: readOverride('dsh.live.silenceMs', LIVE_DEFAULTS.silenceMs, Number),
        minSegmentMs: readOverride('dsh.live.minSegmentMs', LIVE_DEFAULTS.minSegmentMs, Number),
        vadThreshold: readOverride('dsh.live.vadThreshold', LIVE_DEFAULTS.vadThreshold, Number),
        interimWindowSeconds: readOverride('dsh.live.interimWindowSeconds', LIVE_DEFAULTS.interimWindowSeconds, Number),
      };
    }

    function triggerWords() {
      try {
        const raw = window.localStorage.getItem('dsh.voiceTrigger.words');
        if (raw) {
          const words = raw.split(',').map(function (item) { return item.trim().toLowerCase(); }).filter(Boolean);
          if (words.length > 0) return words;
        }
      } catch (_error) { /* Storage may be unavailable; defaults still apply. */ }
      return DEFAULT_TRIGGER_WORDS;
    }

    function escapeRegExp(text) {
      return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /**
     * Recognize one trigger word as the final spoken word of `text`.
     * @param text - current draft text.
     * @param words - lowercase trigger words.
     * @returns the command text before the trigger, '' when the text is only the trigger,
     *   or undefined when no trigger word ends the text.
     */
    function commandBeforeTrigger(text, words) {
      const trimmed = text.replace(/\s+$/u, '');
      const lower = trimmed.toLowerCase();
      for (let index = 0; index < words.length; index++) {
        const pattern = new RegExp('(?:^|' + TRIGGER_LEAD + ')' + escapeRegExp(words[index]) + '\\s*' + TRIGGER_TAIL, 'u');
        const match = pattern.exec(lower);
        if (match) return trimmed.slice(0, match.index).replace(/[\s,;:—–-]+$/u, '').trim();
      }
      return undefined;
    }

    /**
     * Encode mono floating-point samples as the canonical PCM16 WAV accepted by the Host.
     * @param samples - 16 kHz mono samples.
     * @returns complete little-endian WAV bytes.
     */
    function encodeWave(samples) {
      const bytes = new Uint8Array(44 + samples.length * 2);
      const view = new DataView(bytes.buffer);
      const text = function (at, value) {
        for (let index = 0; index < value.length; index++) bytes[at + index] = value.charCodeAt(index);
      };
      text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data');
      view.setUint32(40, samples.length * 2, true);
      for (let index = 0; index < samples.length; index++) {
        const sample = Math.max(-1, Math.min(1, samples[index]));
        view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
      return bytes;
    }

    /** Encode binary audio for the JSON Remote carrier. */
    function audioBase64(bytes) {
      let text = '';
      for (let index = 0; index < bytes.length; index += 8192) {
        text += String.fromCharCode.apply(null, bytes.subarray(index, index + 8192));
      }
      return btoa(text);
    }

    /** Root-mean-square level of one sample block, 0..1. */
    function rmsLevel(samples) {
      let sum = 0;
      for (let index = 0; index < samples.length; index++) sum += samples[index] * samples[index];
      return Math.sqrt(sum / Math.max(1, samples.length));
    }

    /** Join the draft parts the way live dictation composes them. */
    function composeDraft(pre, finals, interim) {
      const parts = [];
      const head = pre.trim();
      if (head !== '') parts.push(head);
      for (let index = 0; index < finals.length; index++) {
        const part = finals[index].trim();
        if (part !== '') parts.push(part);
      }
      const pending = interim.trim();
      if (pending !== '') parts.push(pending);
      return parts.join(' ');
    }

    function concatChunks(chunks) {
      let length = 0;
      for (let index = 0; index < chunks.length; index++) length += chunks[index].length;
      const result = new Float32Array(length);
      let offset = 0;
      for (let index = 0; index < chunks.length; index++) { result.set(chunks[index], offset); offset += chunks[index].length; }
      return result;
    }

    /**
     * Live dictation engine: captures PCM blocks, closes speech segments on silence,
     * re-transcribes the open segment for interim display, and owns trigger submission.
     * The engine is clock-free: timing derives from sample counts, so tests drive it
     * by feeding chunks and calling `interimTick()`.
     * @param deps - capture-independent hooks: transcription, draft, notification, formatting.
     * @returns the session handle.
     */
    function createLiveSession(deps) {
      const settings = deps.settings;
      const state = {
        running: false, failed: false, busy: false,
        pre: '', finals: [], interim: '',
        open: [], openSamples: 0, lastVoiceSample: 0, silentSamples: 0,
      };
      let chain = Promise.resolve();

      const composed = function () { return composeDraft(state.pre, state.finals, state.interim); };
      const publish = function () { deps.setDraft(composed()); };

      const fail = function (error) {
        if (!state.running || state.failed) return;
        state.failed = true;
        deps.notify({ phase: 'error', message: error instanceof Error ? error.message : String(error) });
        void stop();
      };

      const segmentSamples = function () { return Math.round(settings.minSegmentMs * SAMPLE_RATE / 1000); };
      const silenceSamples = function () { return Math.round(settings.silenceMs * SAMPLE_RATE / 1000); };
      const padSamples = function () { return Math.round(200 * SAMPLE_RATE / 1000); };

      const runTranscribe = function (samples, kind) {
        const run = chain.then(function () {
          if (samples.length === 0) return;
          if (!state.running && kind !== 'final') return;
          state.busy = true;
          deps.notify({ phase: state.running ? 'thinking' : 'finishing' });
          return deps.transcribe(audioBase64(encodeWave(samples))).then(function (result) {
            if (kind === 'final') {
              state.finals.push(result.text);
              state.interim = '';
            } else {
              state.interim = result.text;
            }
            publish();
            if (kind === 'final') afterFinalPublish();
          }).finally(function () { state.busy = false; });
        }).catch(function (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        });
        chain = run;
        return run;
      };

      /** After each final segment: a trailing trigger word ends the command and submits it. */
      const afterFinalPublish = function () {
        if (!state.running) return;
        const command = commandBeforeTrigger(composed(), triggerWords());
        if (command === undefined) return;
        if (command === '') deps.setDraft(deps.format('live.noCommand'));
        else deps.setDraft(command);
        deps.submit();
        // The submitted draft is gone; keep listening for the next command.
        state.pre = ''; state.finals = []; state.interim = '';
      };

      const closeSegment = function () {
        const voiceEnd = Math.min(state.openSamples, state.lastVoiceSample + padSamples());
        const closing = concatChunks(state.open).subarray(0, voiceEnd);
        state.open = []; state.openSamples = 0; state.lastVoiceSample = 0; state.silentSamples = 0;
        void runTranscribe(closing, 'final');
      };

      /** Feed one captured PCM block (16 kHz mono). */
      const onChunk = function (samples) {
        if (!state.running || state.failed) return;
        state.open.push(samples);
        state.openSamples += samples.length;
        if (rmsLevel(samples) >= settings.vadThreshold) {
          state.lastVoiceSample = state.openSamples;
          state.silentSamples = 0;
        } else {
          state.silentSamples += samples.length;
        }
        if (state.openSamples >= deps.limits.maxDurationSeconds * SAMPLE_RATE) {
          void stop();
          return;
        }
        if (state.silentSamples < silenceSamples()) return;
        // A phrase closes only on detected speech; silent audio keeps accumulating for interims.
        if (state.lastVoiceSample >= segmentSamples()) closeSegment();
      };

      /** Called by the owner's interim timer; re-transcribes the recent window for live display.
       * Deliberately independent of the voice-energy detector: while any audio accumulates,
       * the draft must keep typing even if the threshold is mis-tuned. */
      const interimTick = function () {
        if (!state.running || state.busy || state.failed) return;
        if (state.openSamples < Math.round(1500 * SAMPLE_RATE / 1000)) return;
        const windowSamples = Math.min(state.openSamples, settings.interimWindowSeconds * SAMPLE_RATE);
        const snapshot = concatChunks(state.open).subarray(state.openSamples - windowSamples);
        void runTranscribe(snapshot, 'interim');
      };

      const start = function () {
        if (state.running) return;
        state.running = true;
        state.failed = false;
        state.pre = deps.getDraft();
        deps.setActive(true);
        deps.notify({ phase: 'listening', message: '' });
      };

      /** Finish the session and flush the open segment as one final transcript.
       * When the energy detector never saw speech but audio accumulated anyway
       * (threshold mis-tuned), the whole open buffer is flushed instead of dropped. */
      const stop = function () {
        if (!state.running) return chain;
        state.running = false;
        const voiceEnd = Math.min(state.openSamples, state.lastVoiceSample + padSamples());
        const closing = state.lastVoiceSample >= segmentSamples()
          ? concatChunks(state.open).subarray(0, voiceEnd)
          : state.openSamples >= segmentSamples() ? concatChunks(state.open) : new Float32Array(0);
        state.open = []; state.openSamples = 0; state.lastVoiceSample = 0; state.silentSamples = 0;
        if (closing.length > 0) void runTranscribe(closing, 'final');
        return chain.then(async function () {
          state.busy = false;
          if (!state.failed) deps.notify({ phase: 'idle' });
          deps.setActive(false);
          if (deps.release) await deps.release();
        });
      };

      return {
        start, stop, onChunk, interimTick,
        get running() { return state.running; },
        get text() { return composed(); },
      };
    }

    /** Shared live state so the composer dock can show what the tool-row button started. */
    const liveStore = {
      snapshot: { phase: 'idle', message: '' },
      listeners: new Set(),
      set(patch) {
        liveStore.snapshot = Object.assign({}, liveStore.snapshot, patch);
        for (const listener of liveStore.listeners) listener();
      },
      subscribe(listener) {
        liveStore.listeners.add(listener);
        return function () { liveStore.listeners.delete(listener); };
      },
    };

    /** Module-level flag: the draft watcher stands down while live dictation owns the draft. */
    let liveActive = false;

    function useLiveState() {
      const [snapshot, setSnapshot] = useState(liveStore.snapshot);
      useEffect(function () { return liveStore.subscribe(function () { setSnapshot(liveStore.snapshot); }); }, []);
      return snapshot;
    }

    const NO_COMMAND_TEXT = 'No command defined';

    /**
     * Invisible composer occupant: submits a voice-inserted (or pasted) command that ends
     * with the trigger word. Suppressed while live dictation owns the draft, because the
     * live session performs the same trigger handling with its own bookkeeping.
     */
    function VoiceActionTrigger({ inputActions, useInput }) {
      const input = useInput(function (state) { return state; });
      const previous = useRef({ revision: -1, length: -1, at: 0 });
      useEffect(function () {
        const now = Date.now();
        const prior = previous.current;
        previous.current = { revision: input.draftRev, length: input.draft.length, at: now };
        if (liveActive) return;
        if (input.phase !== 'plain' || input.draftRev === prior.revision) return;
        if (input.draft.length - prior.length < BULK_INSERTION_CHARS) return;
        if (now - prior.at < MIN_INSERTION_GAP_MS) return;
        const command = commandBeforeTrigger(input.draft, triggerWords());
        if (command === undefined) return;
        if (command === '') {
          inputActions.setDraft(NO_COMMAND_TEXT);
          return;
        }
        // Reference chips cannot be rebuilt from plain text; keep the draft intact when they are present.
        if (input.occurrences.length === 0) inputActions.setDraft(command);
        inputActions.submit();
      }, [input, inputActions]);
      return null;
    }

    function MicIcon() {
      return React.createElement('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true,
      }, React.createElement('path', {
        d: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z',
      }));
    }

    /** Browser microphone capture producing 16 kHz mono blocks. */
    function createBrowserCapture() {
      let stream = undefined, context = undefined, processor = undefined, source = undefined;
      return {
        async start(onChunk, onEnded) {
          const devices = navigator.mediaDevices;
          if (!devices || typeof AudioContext === 'undefined') throw new Error('Web Audio is unavailable');
          let acquired;
          try {
            acquired = await devices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
          } catch (error) {
            throw new Error(error && error.name === 'NotAllowedError' ? 'permission denied' : 'capture failed');
          }
          stream = acquired;
          context = new AudioContext({ sampleRate: SAMPLE_RATE });
          if (context.state === 'suspended') await context.resume();
          source = context.createMediaStreamSource(stream);
          processor = context.createScriptProcessor(4096, 1, 1);
          processor.onaudioprocess = function (event) {
            onChunk(new Float32Array(event.inputBuffer.getChannelData(0)));
          };
          // A muted gain keeps the capture graph pumping without echoing the microphone.
          const mute = context.createGain();
          mute.gain.value = 0;
          source.connect(processor);
          processor.connect(mute);
          mute.connect(context.destination);
          for (const track of stream.getAudioTracks()) {
            track.addEventListener('ended', function () { onEnded(); }, { once: true });
          }
        },
        async stop() {
          try {
            if (processor) processor.disconnect();
            if (source) source.disconnect();
            if (stream) for (const track of stream.getTracks()) track.stop();
          } finally {
            stream = undefined; processor = undefined; source = undefined;
            const closing = context;
            context = undefined;
            if (closing && closing.state !== 'closed') await closing.close();
          }
        },
      };
    }

    /**
     * Tool-row microphone: starts or stops a live dictation session that types the
     * transcript into the draft while the user speaks.
     */
    function LiveMicButton(props) {
      const { inputActions, useInput, speech, t } = props;
      const input = useInput(function (state) { return state; });
      const inputStateRef = useRef(input);
      inputStateRef.current = input;
      const live = useLiveState();
      const sessionRef = useRef(undefined);
      const captureRef = useRef(undefined);
      const interimRef = useRef(undefined);
      const cancelRef = useRef(undefined);

      useEffect(function () {
        return function () {
          // Leaving the Session (or unmount) must release the microphone and remote calls.
          clearInterval(interimRef.current);
          const session = sessionRef.current;
          const cancel = cancelRef.current;
          void (session ? session.stop() : Promise.resolve()).then(function () {
            if (cancel) cancel.abort();
          });
        };
      }, []);

      const toggle = function () {
        const session = sessionRef.current;
        if (session && session.running) {
          clearInterval(interimRef.current);
          interimRef.current = undefined;
          const cancel = cancelRef.current;
          void session.stop().then(function () {
            if (cancel) cancel.abort();
            cancelRef.current = undefined;
          });
          return;
        }
        void (async function () {
          if (!speech) {
            liveStore.set({ phase: 'error', message: t('live.notReady') });
            return;
          }
          const cancel = new AbortController();
          cancelRef.current = cancel;
          try {
            // Remote calls answer with a RemoteResult envelope: unwrap or throw.
            const catalogResult = await speech.catalog();
            if (!catalogResult.ok) throw catalogResult.error || new Error('speech catalog failed');
            const catalog = catalogResult.value;
            const provider = catalog.providers.find(function (item) { return item.id === catalog.selection.providerId; });
            const phase = provider === undefined ? undefined : provider.preparation.phase;
            if (phase !== 'ready' && phase !== 'standby' && phase !== 'waking') {
              liveStore.set({ phase: 'error', message: t('live.notReady') });
              return;
            }
            const capture = createBrowserCapture();
            const session = createLiveSession({
              settings: liveSettings(),
              limits: { maxDurationSeconds: catalog.maxDurationSeconds },
              transcribe: function (encoded) {
                return speech.transcribe({
                  audioBase64: encoded,
                  providerId: catalog.selection.providerId,
                  language: catalog.selection.language,
                }, cancel.signal).then(function (result) {
                  if (!result.ok) throw result.error || new Error('transcription failed');
                  return result.value;
                });
              },
              getDraft: function () { return inputStateRef.current.draft; },
              setDraft: function (text) { inputActions.setDraft(text); },
              submit: function () { inputActions.submit(); },
              notify: function (patch) { liveStore.set(patch); },
              setActive: function (value) { liveActive = value; },
              format: function (key) { return t(key); },
              release: async function () {
                const current = captureRef.current;
                captureRef.current = undefined;
                if (current) await current.stop();
              },
            });
            sessionRef.current = session;
            captureRef.current = capture;
            session.start();
            await capture.start(function (chunk) { session.onChunk(chunk); }, function () {
              // The device disappeared: end the session (release runs through stop).
              clearInterval(interimRef.current);
              interimRef.current = undefined;
              void session.stop().then(function () { cancel.abort(); });
            });
            if (!session.running) return; // stopped during startup; release already ran
            interimRef.current = setInterval(function () { session.interimTick(); }, liveSettings().interimEveryMs);
          } catch (error) {
            const started = sessionRef.current;
            if (started) await started.stop();
            liveStore.set({ phase: 'error', message: t('live.capture', { message: error instanceof Error ? error.message : String(error) }) });
            if (cancelRef.current === cancel) { cancel.abort(); cancelRef.current = undefined; }
          }
        })();
      };

      const active = live.phase === 'listening' || live.phase === 'thinking' || live.phase === 'finishing';
      const disabled = !active && input.phase !== 'plain';
      const label = active ? t('live.stop') : t('live.title');
      return React.createElement('button', {
        type: 'button', onClick: toggle, disabled, title: label, 'aria-label': label,
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 26, height: 26, borderRadius: 6, border: 'none', padding: 0,
          cursor: disabled ? 'default' : 'pointer', background: 'transparent',
          color: 'inherit', opacity: disabled ? 0.4 : active ? 1 : 0.75,
        },
      }, active ? React.createElement('span', {
        style: {
          width: 10, height: 10, borderRadius: '50%', background: '#e5484d', display: 'block',
          boxShadow: '0 0 0 3px rgba(229, 72, 77, 0.25)',
        },
      }) : MicIcon());
    }

    /** Ambient dock line: listening / transcribing / error status of live dictation. */
    function LiveDictationStatus(props) {
      const { t } = props;
      const live = useLiveState();
      if (live.phase === 'idle') return null;
      const text = live.phase === 'listening' ? t('live.listening')
        : live.phase === 'thinking' || live.phase === 'finishing' ? t('live.thinking')
        : (live.message || t('live.capture', { message: 'unknown' }));
      return React.createElement('div', {
        role: 'status',
        style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '2px 12px',
          fontSize: 12, opacity: 0.85, color: live.phase === 'error' ? '#e5484d' : 'inherit',
        },
      }, React.createElement('span', {
        style: {
          width: 8, height: 8, borderRadius: '50%', flex: 'none', background: '#e5484d', display: 'block',
          opacity: live.phase === 'thinking' || live.phase === 'finishing' ? 0.45 : 1,
        },
      }), text);
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.speech'],
      apply(ctx) {
        // Capture the Remote face on the module fiber: 'remote' is declared in the
        // module inject list, so this property resolves. Callbacks below close over
        // this face instead of touching ctx (fiber-declared services only).
        const remoteFace = ctx.remote;
        ctx.effect(function () { return ctx.locale.register(NS, LOCALE); });
        // The status line and the draft watcher need no speech Remote.
        ctx.slots.inject('conversation.composer.dock', function () {
          return ctx.slots.register({
            name: 'conversation.composer.dock', id: 'live-dictation-status', order: 5, locale: NS,
          }, LiveDictationStatus);
        });
        ctx.slots.inject('conversation.composer.dock', function () {
          return ctx.slots.register({
            name: 'conversation.composer.dock', id: 'voice-action-trigger', order: 90, locale: NS,
          }, VoiceActionTrigger);
        });
        // The live microphone reads the speech Remote; register it once the Remote
        // mounts so an absent voice-input bundle only hides the mic, never breaks
        // the page. The Remote face comes from the apply-scope capture above; the
        // registration's inject callback only closes over that value, because
        // Cordis resolves context properties solely through declared services.
        ctx.inject(['remote.speech'], function () {
          ctx.effect(function () {
            ctx.slots.inject('conversation.input.left', function () {
              return ctx.slots.register({
                name: 'conversation.input.left', id: 'live-dictation-mic', order: 10, locale: NS,
                inject: function () { return { speech: remoteFace.speech }; },
              }, LiveMicButton);
            });
          });
        });
      },
      // Test surface: inert for the module loader, used by the smoke tests.
      __test: {
        createLiveSession, encodeWave, audioBase64, composeDraft, commandBeforeTrigger,
        triggerWords, liveSettings,
        isLiveActive: function () { return liveActive; },
        setLiveActive: function (value) { liveActive = value; },
      },
    };
  },
});
