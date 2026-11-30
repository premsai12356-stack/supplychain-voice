import test from 'node:test';
import assert from 'node:assert/strict';
import { getSpeechRecognition, SpeechRecognitionController, speechRecognitionErrorMessage } from '../src/voice.js';

test('detects standard and prefixed browser speech APIs without claiming microphone permission', () => {
  const standard = function StandardRecognition() {};
  const prefixed = function PrefixedRecognition() {};
  assert.equal(getSpeechRecognition({ SpeechRecognition: standard }), standard);
  assert.equal(getSpeechRecognition({ webkitSpeechRecognition: prefixed }), prefixed);
  assert.equal(getSpeechRecognition({}), null);
});

test('maps common speech failures to actionable fallbacks', () => {
  assert.match(speechRecognitionErrorMessage('not-allowed'), /permission was denied/i);
  assert.match(speechRecognitionErrorMessage('audio-capture'), /No microphone/i);
  assert.match(speechRecognitionErrorMessage('network'), /service/i);
  assert.match(speechRecognitionErrorMessage('no-speech'), /No speech/i);
  assert.match(speechRecognitionErrorMessage('unknown'), /type a transcript/i);
});

class FakeRecognition {
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;
  start() { this.startCalls++; }
  stop() { this.stopCalls++; }
  abort() { this.abortCalls++; }
  emitStart() { this.onstart?.(); }
  emitResult(...results) { this.onresult?.({ results }); }
  emitError(error) { this.onerror?.({ error }); }
  emitEnd() { this.onend?.(); }
}

const result = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });

function makeSession() {
  const recognizers = [];
  const states = [];
  const transcripts = [];
  const controller = new SpeechRecognitionController({
    createRecognition: () => { const recognizer = new FakeRecognition(); recognizers.push(recognizer); return recognizer; },
    onState: (state) => states.push(state),
    onTranscript: (transcript) => transcripts.push(transcript)
  });
  return { controller, recognizers, states, transcripts };
}

test('keeps one continuous session through final and interim utterances until explicit stop', () => {
  const { controller, recognizers, states, transcripts } = makeSession();
  assert.equal(controller.start('en-IN'), true);
  const recognizer = recognizers[0];
  assert.equal(recognizer.continuous, true);
  assert.equal(recognizer.interimResults, true);
  assert.equal(recognizer.lang, 'en-IN');
  recognizer.emitStart();
  recognizer.emitResult(result('We expected 100 boxes', true), result('but only 95 arrived', false));
  assert.equal(controller.active, true);
  assert.equal(transcripts.at(-1).transcript, 'We expected 100 boxes but only 95 arrived');
  assert.equal(transcripts.at(-1).finalTranscript, 'We expected 100 boxes');
  assert.equal(transcripts.at(-1).interimTranscript, 'but only 95 arrived');
  assert.equal(states.at(-1).state, 'listening');
  assert.equal(controller.stop(), true);
  assert.equal(states.at(-1).state, 'processing');
  recognizer.emitResult(result('We expected 100 boxes', true), result('but only 95 arrived', true));
  recognizer.emitEnd();
  assert.equal(controller.active, false);
  assert.equal(states.at(-1).state, 'success');
  assert.deepEqual(states.map(({ state }) => state), ['starting', 'listening', 'listening', 'processing', 'success']);
  assert.match(states.at(-1).message, /review it/i);
});

test('does not mark interim-only speech as a successful transcript after stop', () => {
  const { controller, recognizers, states } = makeSession();
  controller.start('en-IN');
  const recognizer = recognizers[0];
  recognizer.emitStart();
  recognizer.emitResult(result('The shipment was', false));
  controller.stop();
  recognizer.emitEnd();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.match(states.at(-1).message, /incomplete/i);
});

test('shows a retry path when recognition ends without speech', () => {
  const { controller, recognizers, states } = makeSession();
  controller.start('te-IN');
  recognizers[0].emitStart();
  recognizers[0].emitEnd();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.match(states.at(-1).message, /No usable speech/i);
});

test('surfaces recognition service errors and allows a fresh retry', () => {
  const { controller, recognizers, states } = makeSession();
  controller.start('hi-IN');
  const failed = recognizers[0];
  failed.emitStart();
  failed.emitError('network');
  failed.emitEnd();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.match(states.at(-1).message, /could not reach/i);
  assert.equal(controller.start('hi-IN'), true);
  assert.equal(recognizers.length, 2);
});

test('surfaces microphone permission denial without claiming capture started', () => {
  const { controller, recognizers, states } = makeSession();
  controller.start('en-IN');
  recognizers[0].emitError('not-allowed');
  recognizers[0].emitEnd();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.match(states.at(-1).message, /permission was denied/i);
});

test('prevents duplicate starts and repeated stop calls', () => {
  const { controller, recognizers } = makeSession();
  assert.equal(controller.start('en-IN'), true);
  assert.equal(controller.start('en-IN'), false);
  assert.equal(recognizers.length, 1);
  assert.equal(controller.stop(), true);
  assert.equal(controller.stop(), false);
  assert.equal(recognizers[0].stopCalls, 1);
});

test('recovers if microphone startup never produces an onstart event', async () => {
  const recognizer = new FakeRecognition();
  const states = [];
  const controller = new SpeechRecognitionController({
    createRecognition: () => recognizer,
    onState: (state) => states.push(state),
    startTimeoutMs: 5
  });
  controller.start('en-IN');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(controller.active, false);
  assert.equal(recognizer.abortCalls, 1);
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.match(states.at(-1).message, /did not start/i);
});

test('does not restart after an unexpected browser end and ignores cancelled callbacks', () => {
  const { controller, recognizers, states, transcripts } = makeSession();
  controller.start('en-IN');
  const recognizer = recognizers[0];
  recognizer.emitStart();
  recognizer.emitResult(result('We expected 100 boxes', true));
  recognizer.emitEnd();
  assert.equal(controller.active, false);
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).canRetry, true);
  assert.equal(recognizers.length, 1);

  controller.start('en-IN');
  const cancelled = recognizers[1];
  const count = transcripts.length;
  controller.cancel();
  cancelled.emitResult(result('stale result', true));
  cancelled.emitEnd();
  assert.equal(transcripts.length, count);
  assert.equal(cancelled.abortCalls, 1);
});
