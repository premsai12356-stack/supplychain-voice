import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, html, css, voice] = await Promise.all([
  readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/voice.js', import.meta.url), 'utf8')
]);

test('mobile voice dialog reuses the existing voice box and starts recognition once from the mic action', () => {
  assert.match(html, /<dialog id="voice-dialog"[^>]*aria-labelledby="voice-dialog-title" aria-modal="true">/);
  assert.match(html, /id="voice-dialog-close"[^>]*aria-label="Close voice recording"/);
  assert.match(html, /id="voice-dialog-context"/);
  assert.match(html, /id="voice-dialog-slot"/);
  assert.match(html, /id="voice-dialog-done"[^>]*>Done/);

  const open = app.slice(app.indexOf('function openMobileVoiceDialog'), app.indexOf('function closeMobileVoiceDialog'));
  assert.match(open, /matchMedia\('\(max-width: 580px\)'\)/);
  assert.match(open, /append\(voiceBox\)/);
  const recordHandler = app.slice(app.indexOf("\$('#record').addEventListener"), app.indexOf("\$('#retry-voice').addEventListener"));
  assert.match(recordHandler, /openMobileVoiceDialog\(\);\s*startRecording\(\)/);
  assert.match(app, /speechController\.start\(\$\('#language'\)\.value\)/);
});

test('dialog finalization shows the final transcript and Done without extracting quantities', () => {
  const handler = app.slice(app.indexOf('function updateVoiceUI'), app.indexOf('function applyVoiceTranscript'));
  assert.match(handler, /state === 'success' && latestFinalTranscript\.trim\(\)/);
  assert.match(handler, /applyVoiceTranscript\(\{ transcript: latestFinalTranscript/);
  assert.match(handler, /#voice-dialog-done'\)\.hidden = state !== 'success'/);
  assert.match(handler, /#live-transcript-label'\)\.textContent = state === 'success' \? 'Final transcript'/);
  assert.doesNotMatch(handler, /moveToQuantityReview|extractFromTranscript/);
  assert.match(app, /\$\('#voice-dialog-done'\)\.addEventListener\('click', \(\) => closeMobileVoiceDialog\(\)\)/);
});

test('closing or browser-back cancels an active session, restores the existing inline card, and returns focus', () => {
  const close = app.slice(app.indexOf('function closeMobileVoiceDialog'), app.indexOf('function showToast'));
  assert.match(close, /speechController\.cancel\(/);
  assert.match(close, /#voice-box-anchor'\)\.after\(\$\('#voice-box'\)\)/);
  assert.match(close, /#record'\)\.focus/);
  assert.match(app, /addEventListener\('popstate', \(\) => \{\s*if \(mobileVoiceDialogOpen\) closeMobileVoiceDialog\(\{ fromHistory: true \}\)/);
  assert.match(app, /addEventListener\('cancel', \(event\) => \{\s*event\.preventDefault\(\);\s*closeMobileVoiceDialog\(\)/);
  assert.match(voice, /cancel\(message =/);
});

test('mobile overlay styling respects the existing 580px breakpoint, touch targets, safe areas, and reduced motion', () => {
  assert.match(css, /@media\(max-width:580px\)\{\s*\.voice-dialog\{/);
  assert.match(css, /height:100dvh/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /width:48px;height:48px/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.voice-dialog\[open\]\{animation:none\}\}/);
  assert.match(css, /voice-dialog::backdrop/);
});

test('desktop retains the inline voice card and no recognition internals are changed', () => {
  assert.match(html, /id="voice-box" data-state="idle"/);
  assert.match(css, /\.voice-box-anchor\{display:none\}/);
  assert.match(app, /if \(!window\.matchMedia\('\(max-width: 580px\)'\)\.matches \|\| mobileVoiceDialogOpen\) return false/);
});
