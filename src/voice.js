export function getSpeechRecognition(scope = globalThis) {
  return scope?.SpeechRecognition ?? scope?.webkitSpeechRecognition ?? null;
}

export function speechRecognitionErrorMessage(code) {
  const messages = {
    'not-allowed': 'Microphone permission was denied. Allow it for this site or type a transcript instead.',
    'service-not-allowed': 'The browser speech service is unavailable or blocked. Type a transcript or use a sample.',
    'audio-capture': 'No microphone was available. Check the device or enter the transcript manually.',
    network: 'Speech recognition could not reach its service. Use a sample or enter the transcript manually.',
    'no-speech': 'No speech was detected. Try again or type the report.',
    aborted: 'Speech capture was stopped. Review any transcript text before continuing.'
  };
  return messages[code] || 'Speech recognition failed. Type a transcript or use a sample instead.';
}

const cleanSpeech = (parts) => parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

/** Owns one browser recognition session and makes end/error behavior explicit. */
export class SpeechRecognitionController {
  constructor({ createRecognition, onState = () => {}, onTranscript = () => {}, errorMessage = speechRecognitionErrorMessage, startTimeoutMs = 12000 }) {
    this.createRecognition = createRecognition;
    this.onState = onState;
    this.onTranscript = onTranscript;
    this.errorMessage = errorMessage;
    this.startTimeoutMs = startTimeoutMs;
    this.session = null;
  }

  get active() { return this.session !== null; }
  get state() { return this.session?.phase || 'idle'; }

  start(lang) {
    if (this.active) return false;
    let recognizer;
    try {
      recognizer = this.createRecognition();
      recognizer.lang = lang;
      recognizer.continuous = true;
      recognizer.interimResults = true;
      recognizer.maxAlternatives = 1;
    } catch (error) {
      this.onState({ state: 'error', message: `Could not start voice recognition (${error.message}). Use manual or sample entry.`, canRetry: true });
      return false;
    }

    const session = {
      recognizer, phase: 'starting', stopRequested: false, cancelled: false,
      error: null, finalTranscript: '', interimTranscript: ''
    };
    this.session = session;
    this.onState({ state: 'starting', message: `Requesting microphone and ${lang} recognition. Browser speech services may process audio outside this device.`, canRetry: false });

    recognizer.onstart = () => {
      if (this.session !== session || session.cancelled) return;
      clearTimeout(session.startTimer);
      session.startTimer = null;
      session.phase = 'listening';
      this.onState({ state: 'listening', message: `Listening in ${lang}. Speak naturally; pause briefly or tap to finish. Review and correct the transcript.`, canRetry: false });
    };
    recognizer.onresult = (event) => {
      if (this.session !== session || session.cancelled) return;
      const finalParts = [];
      const interimParts = [];
      for (const result of Array.from(event.results || [])) {
        const text = result?.[0]?.transcript?.trim();
        if (!text) continue;
        (result.isFinal ? finalParts : interimParts).push(text);
      }
      session.finalTranscript = cleanSpeech(finalParts);
      session.interimTranscript = cleanSpeech(interimParts);
      const transcript = cleanSpeech([session.finalTranscript, session.interimTranscript]);
      this.onTranscript({ transcript, finalTranscript: session.finalTranscript, interimTranscript: session.interimTranscript });
      if (session.phase !== 'processing' && !session.error) {
        session.phase = 'listening';
        this.onState({ state: 'listening', message: transcript ? 'Speech received; still listening. Pause briefly or tap to finish.' : 'Listening. Speak your report, then pause briefly or tap to finish.', canRetry: false });
      }
    };
    recognizer.onerror = (event) => {
      if (this.session !== session || session.cancelled) return;
      clearTimeout(session.startTimer);
      session.startTimer = null;
      if (event.error === 'aborted' && session.stopRequested) return;
      session.error = this.errorMessage(event.error);
      session.phase = 'error';
      this.onState({ state: 'error', message: session.error, canRetry: false });
    };
    recognizer.onend = () => {
      if (this.session !== session || session.cancelled) return;
      clearTimeout(session.startTimer);
      session.startTimer = null;
      const hasFinal = Boolean(session.finalTranscript.trim());
      const hasInterim = Boolean(session.interimTranscript.trim());
      let outcome;
      if (session.error) {
        outcome = { state: 'error', message: session.error, canRetry: true };
      } else if (hasInterim) {
        outcome = { state: 'error', message: 'Speech ended before a final transcript was returned. The text may be incomplete; retry or edit it before continuing.', canRetry: true };
      } else if (session.stopRequested && hasFinal) {
        outcome = { state: 'success', message: 'Transcript received. Review it for missing words before extracting quantities.', canRetry: false };
      } else if (hasFinal) {
        outcome = { state: 'error', message: 'The browser stopped listening unexpectedly. Check the transcript for missing words, then retry if needed.', canRetry: true };
      } else {
        outcome = { state: 'error', message: 'No usable speech was returned. Try the microphone again or use manual/sample entry.', canRetry: true };
      }
      this.session = null;
      this.onState(outcome);
    };

    session.startTimer = setTimeout(() => {
      if (this.session !== session || session.phase !== 'starting') return;
      session.cancelled = true;
      this.session = null;
      try { recognizer.abort?.(); } catch { /* Browser may not have started the service. */ }
      this.onState({ state: 'error', message: 'The microphone did not start. Check browser permission and try again, or enter the transcript.', canRetry: true });
    }, this.startTimeoutMs);
    session.startTimer?.unref?.();

    try {
      recognizer.start();
      return true;
    } catch (error) {
      clearTimeout(session.startTimer);
      if (this.session === session) this.session = null;
      this.onState({ state: 'error', message: `Could not start voice recognition (${error.message}). Use manual or sample entry.`, canRetry: true });
      return false;
    }
  }

  stop() {
    const session = this.session;
    if (!session || session.stopRequested || session.phase === 'error' || session.phase === 'processing') return false;
    session.stopRequested = true;
    session.phase = 'processing';
    this.onState({ state: 'processing', message: 'Finishing speech recognition…', canRetry: false });
    try { session.recognizer.stop(); }
    catch (error) {
      session.error = `Could not finish voice recognition (${error.message}). Review the transcript and retry if needed.`;
      session.phase = 'error';
      this.session = null;
      try { session.recognizer.abort?.(); } catch { /* Browser may already have ended the session. */ }
      this.onState({ state: 'error', message: session.error, canRetry: true });
    }
    return true;
  }

  cancel(message = 'Voice capture cancelled. You can start again when ready.') {
    const session = this.session;
    if (!session) return false;
    this.session = null;
    session.cancelled = true;
    clearTimeout(session.startTimer);
    try {
      if (typeof session.recognizer.abort === 'function') session.recognizer.abort();
      else session.recognizer.stop();
    } catch { /* Browser may already have ended the session. */ }
    this.onState({ state: 'idle', message, canRetry: false });
    return true;
  }
}
