import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [app, html] = await Promise.all([
  readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8')
]);

test('successful voice finalization fills the transcript and waits for explicit employee review', () => {
  const start = app.indexOf('function updateVoiceUI');
  const end = app.indexOf('function applyVoiceTranscript', start);
  assert.ok(start >= 0 && end > start, 'voice UI finalization handler is present');
  const handler = app.slice(start, end);

  assert.match(handler, /if \(state === 'success' && latestFinalTranscript\.trim\(\)\)/);
  assert.match(handler, /applyVoiceTranscript\(\{ transcript: latestFinalTranscript, finalTranscript: latestFinalTranscript, interimTranscript: '' \}\)/);
  assert.doesNotMatch(handler, /moveToQuantityReview|extractFromTranscript/);
  assert.match(app, /\$\('#extract-transcript'\)\.addEventListener\('click', extractFromTranscript\)/);
  assert.match(html, /id="extract-transcript" class="primary-button desktop-extract-button" type="button">Extract quantities<\/button>/);
  assert.match(app, /mobileStep === 2 \? 'Extract quantities'/);
  assert.match(app, /setAttribute\('aria-label', 'Extract quantities'\)/);
});

test('typed transcript input remains connected to the existing edit handler', () => {
  assert.match(app, /\$\('#transcript'\)\.addEventListener\('input', onTranscriptEdited\)/);
});
