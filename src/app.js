import { findPurchaseOrder, findPurchaseOrderLine, purchaseOrders } from './data.js';
import { extractDiscrepancy, reconcileReceivedQuantity, validateQuantities } from './parser.js';
import { createIncident, prioritizeIncidents, readIncidents, summarizeIncidents, updateIncident } from './repository.js';
import { getSpeechRecognition, SpeechRecognitionController } from './voice.js';

const $ = (selector) => document.querySelector(selector);
const DEMO_STORAGE_DISCLOSURE = "Demo data is stored only in this browser. It isn't shared with other devices or users.";
const fields = { expected: $('#expected'), received: $('#received'), damaged: $('#damaged') };
$('#receive-demo-disclosure').textContent = DEMO_STORAGE_DISCLOSURE;
$('#dashboard-demo-disclosure').textContent = DEMO_STORAGE_DISCLOSURE;
const samples = {
  en: (expected, received) => expected === 100 && received === 95
    ? 'We expected 100 boxes from ABC Suppliers, but only 95 arrived. Eight of them are damaged.'
    : `Expected ${expected}, received ${received}, damaged 8. Five units are missing.`,
  te: (expected, received) => `అంచనా ${expected} units, అందినవి ${received} units, damaged 8. ఐదు units missing.`,
  hi: (expected, received) => `ऑर्डर ${expected} units था, मिले ${received} units, damaged 8. पांच units कम हैं.`
};
let selectedOrderId = 'PO-1024';
let selectedLineId = 'BOX-100';
let speechController = null;
let voiceState = 'idle';
let latestFinalTranscript = '';
let transcriptEditedDuringCapture = false;
let transcriptSource = 'typed';
let originalRecognizedTranscript = '';
let transcriptWasEdited = false;
let extractionCurrent = false;
let mobileStep = 1;
let mobileVoiceDialogOpen = false;
let voiceDialogHistoryEntry = false;
let submissionKey = createSubmissionKey();
let submissionInProgress = false;
let toastTimer;
const unresolvedAmbiguities = new Set();

function createSubmissionKey() {
  return globalThis.crypto?.randomUUID?.() ?? `submission-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function currentOrder() { return findPurchaseOrder(selectedOrderId); }
function currentLine() { return findPurchaseOrderLine(selectedOrderId, selectedLineId); }

function openMobileVoiceDialog() {
  if (!window.matchMedia('(max-width: 580px)').matches || mobileVoiceDialogOpen) return false;
  const dialog = $('#voice-dialog');
  const voiceBox = $('#voice-box');
  $('#voice-dialog-context').textContent = [currentOrder()?.id ?? selectedOrderId, currentOrder()?.supplier ?? 'Purchase order', currentLine()?.name ?? 'Selected item'].join(' · ');
  $('#voice-dialog-slot').append(voiceBox);
  mobileVoiceDialogOpen = true;
  $('#voice-dialog-done').hidden = true;
  $('#live-transcript-label').textContent = 'Recognized so far';
  if (!dialog.open) dialog.showModal();
  try {
    history.pushState({ ...(history.state || {}), supplyChainVoiceDialog: true }, '', location.href);
    voiceDialogHistoryEntry = true;
  } catch {
    voiceDialogHistoryEntry = false;
  }
  return true;
}

function closeMobileVoiceDialog({ fromHistory = false } = {}) {
  if (!mobileVoiceDialogOpen) return;
  const dialog = $('#voice-dialog');
  const wasSuccessful = voiceState === 'success';
  mobileVoiceDialogOpen = false;
  if (!wasSuccessful && speechController?.active) {
    speechController.cancel('Voice capture stopped because the recording dialog was closed. Retry or enter the transcript manually.');
  }
  $('#voice-box-anchor').after($('#voice-box'));
  if (dialog.open) dialog.close();
  if (!fromHistory && voiceDialogHistoryEntry && history.state?.supplyChainVoiceDialog) {
    history.back();
  }
  voiceDialogHistoryEntry = false;
  $('#mobile-primary').disabled = mobileStep === 2 && !isVoiceReviewReady();
  $('#record').hidden = false;
  $('#record').focus({ preventScroll: true });
}

function showToast(message) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function setStorageWarning(error) {
  const message = `Incident storage is unavailable: ${error.message} No records were replaced. Check this browser's site storage before trying again.`;
  for (const node of [$('#storage-warning'), $('#dashboard-storage-warning')]) { node.textContent = message; node.hidden = false; }
}

function clearStorageWarning() {
  for (const node of [$('#storage-warning'), $('#dashboard-storage-warning')]) { node.textContent = ''; node.hidden = true; }
}

function loadIncidents() {
  try { const incidents = readIncidents(); clearStorageWarning(); return incidents; }
  catch (error) { setStorageWarning(error); return null; }
}

function formatDate(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const date = new Date(typeof value === 'string' && value.includes('T') ? value : `${value}T12:00:00`);
  return Number.isNaN(date.valueOf()) ? 'Date not set' : new Intl.DateTimeFormat(undefined, options).format(date);
}

function formatDateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Date not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function resetReport(contextChanged = false) {
  speechController?.cancel('Purchase order changed. Voice capture stopped.');
  voiceState = 'idle';
  latestFinalTranscript = '';
  submissionKey = createSubmissionKey();
  submissionInProgress = false;
  $('#transcript').value = '';
  transcriptSource = 'typed';
  originalRecognizedTranscript = '';
  transcriptWasEdited = false;
  $('#original-transcript-note').hidden = true;
  $('#original-transcript-text').textContent = '';
  $('#original-transcript-review').hidden = true;
  $('#original-transcript-review-text').textContent = '';
  $('#live-transcript').hidden = true;
  $('#live-final').textContent = '';
  $('#live-interim').textContent = '';
  $('#live-placeholder').hidden = false;
  extractionCurrent = false;
  $('#transcript-source').textContent = 'Typed text · not extracted';
  $('#review-transcript').textContent = 'No transcript entered.';
  fields.received.value = '';
  fields.damaged.value = '';
  $('#wrong-item').checked = false;
  $('#actual-item').value = '';
  $('#actual-item-wrap').hidden = true;
  unresolvedAmbiguities.clear();
  $('#extract-tag').textContent = 'Manual entry';
  $('#extract-tag').classList.remove('auto-tag-active');
  $('#extract-status').textContent = contextChanged ? 'Purchase order line changed. Counts cleared; enter a new transcript or counts.' : 'Enter a transcript or choose a sample. You can also enter counts manually.';
  $('#retry-voice').hidden = true;
  updateVoiceUI({ state: 'idle', message: 'Speak naturally in your language. Tap when you’re ready.', canRetry: false });
  renderCalculation();
}

function renderPurchaseOrder() {
  const order = currentOrder();
  if (!order) return;
  const lineSelect = $('#line-select');
  lineSelect.innerHTML = order.lines.map((line) => `<option value="${escapeHtml(line.id)}">${escapeHtml(line.name)} · ${escapeHtml(line.sku)}</option>`).join('');
  if (!order.lines.some((line) => line.id === selectedLineId)) selectedLineId = order.lines[0].id;
  lineSelect.value = selectedLineId;
  $('#po-heading').textContent = order.id;
  $('#supplier-initial').textContent = order.supplier.slice(0, 1).toUpperCase();
  $('#supplier-name').textContent = order.supplier;
  $('#supplier-location').textContent = `Supplier · ${order.location}`;
  $('#supplier-due').textContent = `Due ${formatDate(order.deliveryDate)}`;
  $('#po-delivery').textContent = formatDate(order.deliveryDate);
  $('#po-dock').textContent = order.dock;
  $('#po-line-count').textContent = `${order.lines.length} ${order.lines.length === 1 ? 'item' : 'items'}`;
  $('#po-lines').innerHTML = order.lines.map((line) => `<tr class="${line.id === selectedLineId ? 'selected-line' : ''}"><td><div class="item-title">${escapeHtml(line.name)}</div><div class="muted">${escapeHtml(line.description)}</div></td><td>${escapeHtml(line.sku)}</td><td><strong>${line.expected}</strong> <span class="muted">${escapeHtml(line.unit)}</span></td></tr>`).join('');
  fields.expected.value = currentLine().expected;
  $('#report-order-context').textContent = `${order.id} · ${order.supplier} · ${currentLine().name} · ${currentLine().expected} ${currentLine().unit} expected`;
  $('#calc-unit').textContent = currentLine().unit;
}

function renderOrderOptions() {
  $('#po-select').innerHTML = purchaseOrders.map((order) => `<option value="${escapeHtml(order.id)}">${escapeHtml(order.id)} · ${escapeHtml(order.supplier)}</option>`).join('');
  $('#po-select').value = selectedOrderId;
  renderPurchaseOrder();
}

function quantities() {
  return Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value === '' ? null : Number(input.value)]));
}

function renderCalculation() {
  const result = validateQuantities(quantities());
  $('#missing').textContent = result.valid ? result.missing : '—';
  $('#usable').textContent = result.valid ? result.usable : '—';
  $('#overage').textContent = result.valid ? result.overage : '—';
  $('#overage-group').hidden = !result.valid || result.overage === 0;
  const err = $('#validation');
  const meaningful = fields.received.value !== '' || fields.damaged.value !== '';
  err.hidden = result.valid || !meaningful;
  err.textContent = result.errors.join(' ');
  fields.received.setAttribute('aria-invalid', result.errors.some((e) => /received/i.test(e)) ? 'true' : 'false');
  fields.damaged.setAttribute('aria-invalid', result.errors.some((e) => /damaged/i.test(e)) ? 'true' : 'false');
  return result;
}

function extractFromTranscript() {
  const transcript = $('#transcript').value;
  if (!isVoiceReviewReady()) {
    $('#voice-status').textContent = speechController?.active ? 'Finish speaking and tap Stop before reviewing quantities.' : 'Voice capture did not finish successfully. Retry, or edit the transcript to continue with typed text.';
    return null;
  }
  if (!transcript.trim()) { resetReport(); return null; }
  extractionCurrent = true;
  $('#review-transcript').textContent = transcript.trim();
  const keepOriginalVisible = transcriptSource === 'voice' && transcriptWasEdited && originalRecognizedTranscript;
  $('#original-transcript-review').hidden = !keepOriginalVisible;
  $('#original-transcript-review-text').textContent = keepOriginalVisible ? originalRecognizedTranscript : '';
  const parsed = extractDiscrepancy(transcript);
  const receivedResult = reconcileReceivedQuantity(parsed, currentLine()?.expected);
  fields.expected.value = currentLine()?.expected ?? '';
  fields.received.value = receivedResult.received ?? '';
  fields.damaged.value = parsed.damaged ?? '';
  unresolvedAmbiguities.clear();
  parsed.ambiguities.forEach(({ field }) => { if (field !== 'expected') unresolvedAmbiguities.add(field); });
  if (receivedResult.conflict) unresolvedAmbiguities.add('received');
  $('#wrong-item').checked = parsed.wrongItemMentioned;
  $('#actual-item-wrap').hidden = !$('#wrong-item').checked;
  const sourceLabel = transcriptSource === 'voice' ? `${transcriptWasEdited ? 'edited ' : ''}voice transcript` : transcriptSource === 'sample' ? 'sample transcript' : 'typed transcript';
  $('#extract-tag').textContent = `Rule-based · ${sourceLabel}`;
  $('#extract-tag').classList.add('auto-tag-active');
  $('#transcript-source').textContent = `${transcriptSource === 'voice' ? `Voice${transcriptWasEdited ? ' · edited' : ''}` : transcriptSource === 'sample' ? 'Sample · not voice' : 'Typed text'} · extracted`;
  const warnings = [];
  if (unresolvedAmbiguities.size) warnings.push(`Conflicting, approximate, or unclear ${[...unresolvedAmbiguities].join(', ')} quantities need your check. Enter the confirmed counts before review.`);
  if (parsed.ambiguities.some(({ field }) => field === 'expected')) warnings.push('The transcript’s expected quantity is unclear; the selected PO quantity remains authoritative.');
  if (parsed.expected !== null && parsed.expected !== currentLine()?.expected) warnings.push(`Transcript says expected ${parsed.expected}; the selected PO line requires ${currentLine()?.expected}. The PO quantity remains authoritative.`);
  if ($('#wrong-item').checked) warnings.push('Wrong item language was detected. Describe the item actually received.');
  if (receivedResult.conflict) warnings.push(`The transcript's received and missing counts conflict with the selected PO. Enter the received count you verified.`);
  const found = [receivedResult.received !== null && 'received', parsed.damaged !== null && 'damaged'].filter(Boolean);
  if (!warnings.length && receivedResult.inferred) $('#extract-status').textContent = `Received (${receivedResult.received}) was calculated from the PO expected count and the reported missing count. Verify it against the shipment.`;
  else if (!warnings.length) $('#extract-status').textContent = found.length ? `Possible ${found.join(' and ')} count${found.length > 1 ? 's' : ''} found. Check each number against the shipment and correct it below.` : 'No quantities were recognized. Enter the counts manually or try a sample.';
  else $('#extract-status').textContent = warnings.join(' ');
  renderCalculation();
  return parsed;
}

function renderConfirmationSummary(calc = validateQuantities(quantities())) {
  const order = currentOrder();
  const line = currentLine();
  const q = quantities();
  if (!order || !line) return;
  const rows = [
    ['Purchase order', order.id],
    ['Supplier', order.supplier],
    ['Item', `${line.name} · ${line.sku}`],
    [`Expected · ${line.unit}`, q.expected],
    [`Received · ${line.unit}`, q.received],
    [`Missing · ${line.unit}`, calc.missing ?? '—'],
    [`Damaged · ${line.unit}`, q.damaged],
    [`Usable · ${line.unit}`, calc.usable ?? '—'],
    ['Employee', $('#employee').value.trim() || 'Enter your name above']
  ];
  if (calc.overage > 0) rows.push([`Overage · ${line.unit}`, calc.overage]);
  if ($('#wrong-item').checked) rows.push(['Item received', $('#actual-item').value.trim() || 'Description required']);
  $('#confirm-summary').innerHTML = rows.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join('');
}

function showSubmissionSuccess(incident) {
  const unit = incident.unit || 'units';
  $('#success-summary').innerHTML = `<div><span>Incident ID</span><b>${escapeHtml(incident.id)}</b></div><div><span>Purchase order</span><b>${escapeHtml(incident.po)}</b></div><div><span>Item</span><b>${escapeHtml(incident.itemName || 'Item not recorded')}</b></div><div><span>Discrepancy</span><b>${Number(incident.missing) || 0} missing · ${Number(incident.damaged) || 0} damaged · ${Number(incident.usable) || 0} usable ${escapeHtml(unit)}</b></div>`;
  $('#success-dialog').showModal();
}

function setMobileStep(step) {
  if (step === 1 && mobileStep !== 1 && speechController?.active) speechController.cancel('Voice capture stopped because you returned to the purchase order.');
  mobileStep = Math.max(1, Math.min(3, step));
  $('#receive-view').dataset.mobileStep = String(mobileStep);
  document.querySelectorAll('[data-flow-step]').forEach((node) => {
    const current = Number(node.dataset.flowStep) === mobileStep;
    node.classList.toggle('current', current);
    if (current) node.setAttribute('aria-current', 'step'); else node.removeAttribute('aria-current');
  });
  const secondary = $('#mobile-secondary');
  secondary.hidden = mobileStep === 1;
  secondary.textContent = mobileStep === 2 ? 'Back to PO' : 'Edit transcript';
  $('#mobile-primary').textContent = mobileStep === 1 ? 'Continue to report' : mobileStep === 2 ? 'Extract quantities' : 'Continue to confirmation';
  if (mobileStep === 2) $('#mobile-primary').setAttribute('aria-label', 'Extract quantities');
  else $('#mobile-primary').removeAttribute('aria-label');
  $('#mobile-primary').disabled = mobileStep === 2 && !isVoiceReviewReady();
}

function isVoiceReviewReady() {
  return !speechController?.active && (transcriptSource !== 'voice' || (voiceState === 'success' && Boolean(latestFinalTranscript.trim())));
}

function onTranscriptEdited() {
  const needsTypedFallback = transcriptSource === 'voice' && (speechController?.active || voiceState !== 'success');
  if (speechController?.active) speechController.cancel('Voice capture stopped because the transcript was edited.');
  transcriptEditedDuringCapture = true;
  submissionKey = createSubmissionKey();
  transcriptWasEdited = true;
  if (needsTypedFallback) {
    transcriptSource = 'typed';
    originalRecognizedTranscript = '';
    transcriptWasEdited = false;
  } else if (transcriptSource !== 'voice') transcriptSource = 'typed';
  extractionCurrent = false;
  $('#transcript-source').textContent = transcriptSource === 'voice' ? 'Voice transcript · edited, not extracted' : 'Typed text · not extracted';
  $('#original-transcript-note').hidden = transcriptSource !== 'voice' || !originalRecognizedTranscript;
  $('#original-transcript-text').textContent = originalRecognizedTranscript;
  $('#original-transcript-review').hidden = true;
  $('#original-transcript-review-text').textContent = '';
  $('#review-transcript').textContent = $('#transcript').value.trim() || 'No transcript entered.';
  fields.received.value = '';
  fields.damaged.value = '';
  unresolvedAmbiguities.clear();
  $('#extract-tag').textContent = 'Not extracted';
  $('#extract-tag').classList.remove('auto-tag-active');
  $('#extract-status').textContent = 'Review the transcript, then extract its quantities. You can correct them before confirmation.';
  setMobileStep(mobileStep);
  renderCalculation();
}

function moveToQuantityReview() {
  if (!isVoiceReviewReady()) {
    if (speechController?.active) $('#voice-status').textContent = voiceState === 'processing' ? 'Preparing your transcript… wait for recognition to finish.' : 'Finish speaking and tap Stop before reviewing quantities.';
    else $('#voice-status').textContent = 'Voice capture did not finish successfully. Retry, or edit the transcript to continue with typed text.';
    return false;
  }
  if ($('#transcript').value.trim()) extractFromTranscript();
  else {
    extractionCurrent = true;
    $('#review-transcript').textContent = 'Manual quantity entry · no transcript';
    $('#extract-tag').textContent = 'Manual entry';
    $('#extract-status').textContent = 'Enter the received and damaged counts, then check the calculated values.';
  }
  setMobileStep(3);
  renderCalculation();
  return true;
}

function showView(name) {
  const dashboard = name === 'dashboard';
  if (dashboard && speechController?.active) speechController.cancel('Voice capture stopped because you left the receiving screen.');
  $('#receive-view').hidden = dashboard;
  $('#dashboard-view').hidden = !dashboard;
  document.querySelectorAll('.nav-link[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  if (dashboard) renderDashboard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderDashboard() {
  const incidents = loadIncidents();
  const list = $('#incident-list');
  if (incidents === null) {
    for (const id of ['nav-count', 'stat-total', 'stat-open', 'stat-resolved', 'stat-missing', 'stat-damaged']) $(`#${id}`).textContent = '—';
    $('#incident-total').textContent = 'Data unavailable';
    list.innerHTML = '<div class="incident-empty"><strong>Saved reports could not be read</strong><p>Nothing was cleared or replaced. Check browser storage, then reload.</p></div>';
    return;
  }
  const totals = summarizeIncidents(incidents);
  $('#nav-count').textContent = totals.total;
  $('#stat-total').textContent = totals.total;
  $('#stat-open').textContent = totals.open;
  $('#stat-resolved').textContent = totals.resolved;
  $('#stat-missing').textContent = totals.missing;
  $('#stat-damaged').textContent = totals.damaged;
  $('#incident-total').textContent = `${totals.total} ${totals.total === 1 ? 'report' : 'reports'}`;
  if (!incidents.length) {
    list.innerHTML = '<div class="incident-empty"><strong>No incidents recorded in this browser</strong><p>Reports submitted from this browser profile and origin will appear here.</p><button class="primary-button" data-view="receive">Create first report</button></div>';
    list.querySelector('[data-view]').addEventListener('click', () => showView('receive'));
    return;
  }
  const prioritized = prioritizeIncidents(incidents);
  list.innerHTML = `<div class="incident-table-wrap"><table class="incident-table"><thead><tr><th scope="col">INCIDENT / PO</th><th scope="col">SUPPLIER</th><th scope="col">ITEM</th><th scope="col">EMPLOYEE</th><th scope="col">MISSING</th><th scope="col">DAMAGED</th><th scope="col">STATUS</th><th scope="col">SUBMITTED</th><th scope="col"><span class="sr-only">DETAILS</span></th></tr></thead><tbody>${prioritized.map((item) => {
    const status = item.status === 'Resolved' ? 'Resolved' : 'Open';
    return `<tr class="incident-data-row ${status === 'Open' ? 'row-open' : 'row-resolved'}"><td data-label="Incident / PO"><b>${escapeHtml(item.id)}</b><small>${escapeHtml(item.po || 'PO not recorded')}</small></td><td data-label="Supplier">${escapeHtml(item.supplier || 'Not recorded')}</td><td data-label="Item">${escapeHtml(item.itemName || 'Item not recorded')}${item.actualItem ? `<small>Received: ${escapeHtml(item.actualItem)}</small>` : ''}</td><td data-label="Employee">${escapeHtml(item.employee || 'Not recorded')}</td><td data-label="Missing">${Number(item.missing) || 0}</td><td data-label="Damaged">${Number(item.damaged) || 0}</td><td data-label="Status"><span class="incident-status status-${status.toLowerCase()}">${escapeHtml(status)}</span></td><td data-label="Submitted">${escapeHtml(formatDateTime(item.createdAt))}</td><td data-label="Details"><button class="details-button" data-incident-id="${escapeHtml(item.id)}">View incident</button></td></tr>`;
  }).join('')}</tbody></table></div>`;
  list.querySelectorAll('[data-incident-id]').forEach((button) => button.addEventListener('click', () => openIncidentDetail(button.dataset.incidentId)));
}

function openIncidentDetail(id) {
  const incidents = loadIncidents();
  const incident = incidents?.find((item) => item.id === id);
  if (!incident) { showToast('Incident is no longer available. Reload the dashboard.'); return; }
  const status = incident.status === 'Resolved' ? 'Resolved' : 'Open';
  $('#detail-title').textContent = `${incident.id} · ${incident.po || 'PO not recorded'}`;
  $('#detail-body').innerHTML = `<section class="detail-transcript"><h3>Original transcript</h3><p>${escapeHtml(incident.transcript?.trim() || 'No transcript was saved for this report.')}</p><span class="transcript-source">Source: ${escapeHtml(incident.transcriptSource || 'Not recorded')}</span></section><div class="detail-meta"><div><span>Purchase order</span><b>${escapeHtml(incident.po || 'Not recorded')}</b></div><div><span>Supplier</span><b>${escapeHtml(incident.supplier || 'Not recorded')}</b></div><div><span>Item</span><b>${escapeHtml(incident.itemName || 'Not recorded')}${incident.sku ? ` · ${escapeHtml(incident.sku)}` : ''}</b></div>${incident.actualItem ? `<div><span>Item received</span><b>${escapeHtml(incident.actualItem)}</b></div>` : ''}<div><span>Employee</span><b>${escapeHtml(incident.employee || 'Not recorded')}</b></div><div><span>Submitted</span><b>${escapeHtml(formatDateTime(incident.createdAt))}</b></div></div><div class="detail-grid"><div><span>Expected</span><b>${Number(incident.expected) || 0} ${escapeHtml(incident.unit || 'units')}</b></div><div><span>Received</span><b>${Number(incident.received) || 0} ${escapeHtml(incident.unit || 'units')}</b></div><div><span>Missing</span><b>${Number(incident.missing) || 0} ${escapeHtml(incident.unit || 'units')}</b></div><div><span>Damaged</span><b>${Number(incident.damaged) || 0} ${escapeHtml(incident.unit || 'units')}</b></div><div><span>Usable</span><b>${Number(incident.usable) || 0} ${escapeHtml(incident.unit || 'units')}</b></div></div>`;
  $('#detail-status-copy').textContent = `Status: ${status}`;
  $('#detail-status-copy').className = `detail-status-label status-${status.toLowerCase()}`;
  $('#resolve-incident').hidden = status === 'Resolved';
  $('#detail-dialog').dataset.incidentId = incident.id;
  if (!$('#detail-dialog').open) $('#detail-dialog').showModal();
}

function resolveIncident() {
  const id = $('#detail-dialog').dataset.incidentId;
  try {
    const updated = updateIncident(id, { status: 'Resolved' });
    if (!updated) { showToast('Incident not found. No changes were saved.'); return; }
    renderDashboard();
    openIncidentDetail(id);
    showToast('Incident resolved and saved in this browser.');
  } catch (error) { setStorageWarning(error); showToast(`Could not resolve incident. ${error.message}`); }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function updateManualInput(key) {
  submissionKey = createSubmissionKey();
  unresolvedAmbiguities.delete(key);
  if (key === 'received') unresolvedAmbiguities.delete('missing');
  $('#extract-tag').textContent = 'Manual correction';
  $('#extract-tag').classList.remove('auto-tag-active');
  if (!unresolvedAmbiguities.size) $('#extract-status').textContent = 'Counts are editable. Check each number against the shipment before confirming.';
  renderCalculation();
}

function updateVoiceUI({ state, message, canRetry }) {
  const supported = Boolean(getSpeechRecognition(window));
  if (!supported && state === 'idle') {
    state = 'error';
    message = 'This browser does not expose speech recognition. Type a transcript or choose a sample instead.';
    canRetry = false;
  }
  const previousState = voiceState;
  voiceState = state;
  const record = $('#record');
  const starting = state === 'starting';
  const listening = state === 'listening';
  const processing = state === 'processing';
  const failedSessionEnding = state === 'error' && speechController?.active;
  record.disabled = starting || processing || failedSessionEnding || !supported;
  record.hidden = mobileVoiceDialogOpen && (state === 'success' || state === 'error');
  record.classList.toggle('recording', listening);
  record.classList.toggle('starting', starting);
  record.classList.toggle('finishing', processing);
  record.setAttribute('aria-pressed', String(listening));
  record.setAttribute('aria-label', starting ? 'Microphone starting' : listening ? 'Stop recording' : processing ? 'Preparing transcript' : state === 'error' && !supported ? 'Microphone unavailable' : state === 'error' ? 'Retry recording' : 'Start recording');
  $('#record-title').textContent = starting ? 'Starting microphone…' : listening ? 'Listening… tap to finish' : processing ? 'Preparing your transcript…' : state === 'success' ? 'Recording finished' : state === 'error' ? 'Voice capture needs attention' : 'Tap to speak';
  $('#record-hint').textContent = starting ? 'Getting ready to listen.' : listening ? 'Speak naturally. Brief pauses are okay; tap to finish.' : processing ? 'Waiting for the final words from speech recognition.' : state === 'success' ? 'Transcript is ready. Check it before extracting quantities.' : state === 'error' ? 'Retry, or enter the report as typed text.' : 'Speak naturally in your language. Tap when you’re ready.';
  $('#voice-box').dataset.state = state;
  $('#voice-live').hidden = !listening && !processing;
  $('#live-transcript').hidden = mobileVoiceDialogOpen
    ? !listening && !processing && state !== 'success'
    : !listening && !processing;
  if (mobileVoiceDialogOpen) {
    $('#live-transcript-label').textContent = state === 'success' ? 'Final transcript' : 'Recognized so far';
    $('#voice-dialog-done').hidden = state !== 'success';
    if (state === 'success' && previousState !== 'success') $('#voice-dialog-done').focus({ preventScroll: true });
  }
  $('#mobile-primary').disabled = mobileStep === 2 && !isVoiceReviewReady();
  $('#voice-status').textContent = message === 'Transcript received. Review it for missing words before extracting quantities.'
    ? 'Transcript received. Check it for missing words before extracting quantities.'
    : message;
  $('#voice-status').dataset.state = state;
  $('#retry-voice').hidden = !canRetry;
  if (state === 'success' && latestFinalTranscript.trim()) {
    applyVoiceTranscript({ transcript: latestFinalTranscript, finalTranscript: latestFinalTranscript, interimTranscript: '' });
    $('#live-transcript').hidden = true;
  }
}

function applyVoiceTranscript({ transcript, finalTranscript = '', interimTranscript = '' }) {
  if (transcriptEditedDuringCapture || !transcript.trim()) return;
  latestFinalTranscript = finalTranscript;
  originalRecognizedTranscript = transcript;
  transcriptWasEdited = false;
  $('#original-transcript-note').hidden = true;
  $('#original-transcript-text').textContent = '';
  $('#original-transcript-review').hidden = true;
  $('#original-transcript-review-text').textContent = '';
  $('#transcript').value = transcript;
  $('#original-transcript-text').textContent = transcript;
  $('#live-final').textContent = finalTranscript;
  $('#live-interim').textContent = interimTranscript ? `${finalTranscript ? ' ' : ''}${interimTranscript}` : '';
  $('#live-placeholder').hidden = Boolean(finalTranscript || interimTranscript);
  submissionKey = createSubmissionKey();
  transcriptSource = 'voice';
  extractionCurrent = false;
  $('#transcript-source').textContent = 'Voice transcript · not extracted';
  $('#review-transcript').textContent = transcript;
  fields.received.value = '';
  fields.damaged.value = '';
  $('#extract-tag').textContent = 'Not extracted';
  $('#extract-tag').classList.remove('auto-tag-active');
  renderCalculation();
}

function startRecording() {
  if (speechController?.active) return;
  const SpeechRecognition = getSpeechRecognition(window);
  if (!SpeechRecognition) {
    updateVoiceUI({ state: 'error', message: 'Voice recognition is not supported by this browser. The transcript, sample, and quantity fields still work.', canRetry: false });
    showToast('Voice unavailable. Use transcript, sample, or manual entry.');
    return;
  }
  transcriptEditedDuringCapture = false;
  latestFinalTranscript = '';
  $('#live-final').textContent = '';
  $('#live-interim').textContent = '';
  $('#live-placeholder').hidden = false;
  speechController ??= new SpeechRecognitionController({
    createRecognition: () => new SpeechRecognition(),
    onState: updateVoiceUI,
    onTranscript: applyVoiceTranscript
  });
  speechController.start($('#language').value);
}

function makeSample(kind) {
  const expected = currentLine()?.expected;
  if (!expected) return;
  speechController?.cancel('Voice capture stopped because sample text was selected.');
  transcriptEditedDuringCapture = false;
  originalRecognizedTranscript = '';
  transcriptWasEdited = false;
  $('#original-transcript-note').hidden = true;
  $('#original-transcript-text').textContent = '';
  $('#original-transcript-review').hidden = true;
  $('#original-transcript-review-text').textContent = '';
  $('#live-final').textContent = '';
  $('#live-interim').textContent = '';
  $('#live-placeholder').hidden = false;
  $('#transcript').value = samples[kind](expected, expected - 5);
  submissionKey = createSubmissionKey();
  transcriptSource = 'sample';
  latestFinalTranscript = '';
  extractionCurrent = false;
  updateVoiceUI({ state: 'idle', message: 'Sample selected. This text was not recorded from speech.', canRetry: false });
  $('#transcript-source').textContent = 'Sample · not voice · not extracted';
  $('#review-transcript').textContent = $('#transcript').value;
  fields.received.value = '';
  fields.damaged.value = '';
  $('#extract-tag').textContent = 'Not extracted';
  $('#extract-tag').classList.remove('auto-tag-active');
  $('#extract-status').textContent = 'Sample text is not voice input. Review it, then continue to extract quantities.';
  renderCalculation();
}

function bindEvents() {
  $('#po-select').addEventListener('change', () => {
    selectedOrderId = $('#po-select').value;
    selectedLineId = currentOrder().lines[0].id;
    renderPurchaseOrder();
    resetReport(true);
  });
  $('#line-select').addEventListener('change', () => {
    selectedLineId = $('#line-select').value;
    renderPurchaseOrder();
    resetReport(true);
  });
  $('#transcript').addEventListener('input', onTranscriptEdited);
  $('#expected').addEventListener('input', () => { fields.expected.value = currentLine()?.expected ?? ''; showToast('Expected quantity comes from the selected PO line.'); });
  fields.received.addEventListener('input', () => updateManualInput('received'));
  fields.damaged.addEventListener('input', () => updateManualInput('damaged'));
  $('#wrong-item').addEventListener('change', () => { submissionKey = createSubmissionKey(); $('#actual-item-wrap').hidden = !$('#wrong-item').checked; if (!$('#wrong-item').checked) $('#actual-item').value = ''; });
  $('#actual-item').addEventListener('input', () => { submissionKey = createSubmissionKey(); });
  $('#employee').addEventListener('input', () => {
    submissionKey = createSubmissionKey();
    if ($('#employee').value.trim()) { $('#employee').removeAttribute('aria-invalid'); $('#submit-error').hidden = true; }
    renderConfirmationSummary();
  });
  document.querySelectorAll('.sample-link').forEach((button) => button.addEventListener('click', () => makeSample(button.dataset.sample)));
  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
  $('#record').addEventListener('click', () => {
    if (speechController?.active) {
      if (speechController.state === 'listening') speechController.stop();
      return;
    }
    openMobileVoiceDialog();
    startRecording();
  });
  $('#retry-voice').addEventListener('click', startRecording);
  $('#voice-dialog-close').addEventListener('click', () => closeMobileVoiceDialog());
  $('#voice-dialog-done').addEventListener('click', () => closeMobileVoiceDialog());
  $('#voice-dialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    closeMobileVoiceDialog();
  });
  window.addEventListener('popstate', () => {
    if (mobileVoiceDialogOpen) closeMobileVoiceDialog({ fromHistory: true });
  });
  $('#extract-transcript').addEventListener('click', extractFromTranscript);
  $('#edit-transcript').addEventListener('click', () => { setMobileStep(2); $('#transcript').focus(); });
  $('#language').addEventListener('change', () => speechController?.cancel('Language changed. Tap to restart recognition in the selected language.'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && speechController?.active) speechController.cancel('Voice capture stopped when this tab moved to the background. Retry when you return, or enter the report as typed text.');
  });
  window.addEventListener('pagehide', () => speechController?.cancel('Voice capture stopped because you left this page.'));
  $('#review').addEventListener('click', () => {
    if (!isVoiceReviewReady()) {
      moveToQuantityReview();
      return;
    }
    const result = renderCalculation();
    const errors = [...result.errors];
    if ($('#transcript').value.trim() && !extractionCurrent) errors.push('Extract quantities from the transcript before confirming.');
    if (unresolvedAmbiguities.size) errors.push(`Resolve the conflicting ${[...unresolvedAmbiguities].join(', ')} quantities by entering confirmed values.`);
    if ($('#wrong-item').checked && !$('#actual-item').value.trim()) errors.push('Describe the item received when marking a wrong item.');
    if (loadIncidents() === null) errors.push('Incident storage is unavailable. No report can be saved safely.');
    if (errors.length) { $('#validation').hidden = false; $('#validation').textContent = errors.join(' '); (fields.received.value === '' ? fields.received : fields.damaged).focus(); return; }
    renderConfirmationSummary(result);
    $('#submit-error').hidden = true;
    $('#confirm-dialog').showModal();
  });
  $('#cancel-review').addEventListener('click', () => $('#confirm-dialog').close());
  $('#close-detail').addEventListener('click', () => $('#detail-dialog').close());
  $('#resolve-incident').addEventListener('click', resolveIncident);
  $('#submit-incident').addEventListener('click', () => {
    if (submissionInProgress) return;
    const employee = $('#employee').value.trim();
    if (!employee) { $('#employee').setAttribute('aria-invalid', 'true'); $('#submit-error').hidden = false; $('#submit-error').textContent = 'Enter your name before submitting this report.'; $('#employee').focus(); return; }
    const order = currentOrder(); const line = currentLine(); const q = quantities(); const calc = validateQuantities(q);
    if (!calc.valid || !order || !line) { $('#submit-error').hidden = false; $('#submit-error').textContent = 'The selected PO or quantities are no longer valid. Go back and review them.'; return; }
    const issueTypes = [];
    if (calc.missing) issueTypes.push('Short shipment');
    if (q.damaged) issueTypes.push('Damaged goods');
    if (calc.overage) issueTypes.push('Over-delivery');
    if ($('#wrong-item').checked) issueTypes.push('Wrong item');
    const report = {
      po: order.id, supplier: order.supplier, poLineId: line.id, sku: line.sku, itemName: line.name,
      unit: line.unit, actualItem: $('#wrong-item').checked ? $('#actual-item').value.trim() : '', expected: q.expected,
      received: q.received, damaged: q.damaged, missing: calc.missing, overage: calc.overage, usable: calc.usable,
      issueTypes, employee,
      transcript: transcriptSource === 'voice' && originalRecognizedTranscript ? originalRecognizedTranscript.trim() : $('#transcript').value.trim(),
      reviewedTranscript: transcriptSource === 'voice' && transcriptWasEdited ? $('#transcript').value.trim() : '',
      transcriptSource: $('#transcript').value.trim() ? transcriptSource : '', submissionKey
    };
    submissionInProgress = true;
    const submitButton = $('#submit-incident');
    submitButton.disabled = true;
    submitButton.textContent = 'Recording incident…';
    let incident;
    try {
      incident = createIncident(report);
      const saved = readIncidents().find((item) => item.id === incident.id);
      if (!saved) throw new Error('The saved report could not be verified in browser storage.');
      incident = saved;
    } catch (error) {
      $('#submit-error').hidden = false;
      $('#submit-error').textContent = `The incident could not be confirmed as saved. Your report is still here; try again when storage is available. ${error.message}`;
      setStorageWarning(error);
      submissionInProgress = false;
      submitButton.disabled = false;
      submitButton.textContent = 'Submit incident';
      return;
    }
    submissionInProgress = false;
    submitButton.disabled = false;
    submitButton.textContent = 'Submit incident';
    $('#submit-error').hidden = true;
    $('#confirm-dialog').close();
    renderDashboard();
    showSubmissionSuccess(incident);
  });
  $('#success-dashboard').addEventListener('click', () => {
    $('#success-dialog').close();
    showView('dashboard');
  });
  $('#mobile-primary').addEventListener('click', () => {
    if (mobileStep === 1) { setMobileStep(2); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    else if (mobileStep === 2) moveToQuantityReview();
    else $('#review').click();
  });
  $('#mobile-secondary').addEventListener('click', () => {
    if (mobileStep === 2) setMobileStep(1);
    else setMobileStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

renderOrderOptions();
$('#expected').value = currentLine().expected;
bindEvents();
renderCalculation();
renderDashboard();
setMobileStep(1);
const RecognitionAPI = getSpeechRecognition(window);
updateVoiceUI(RecognitionAPI
  ? { state: 'idle', message: 'Microphone access is requested only when you tap the voice button.', canRetry: false }
  : { state: 'error', message: 'This browser does not expose speech recognition. Type a transcript or choose a sample instead.', canRetry: false });
window.addEventListener('storage', (event) => {
  if (event.key === 'supplychain-voice-incidents-v1') { renderDashboard(); showToast('Incident data changed in another tab in this browser.'); }
});
