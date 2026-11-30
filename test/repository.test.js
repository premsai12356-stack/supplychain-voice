import test from 'node:test';
import assert from 'node:assert/strict';
import { findPurchaseOrder, findPurchaseOrderLine, purchaseOrders } from '../src/data.js';
import { INCIDENT_STORAGE_KEY, IncidentStorageError, createIncident, prioritizeIncidents, readIncidents, summarizeIncidents, updateIncident } from '../src/repository.js';

function memoryStorage(initial = null) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next; },
    raw: () => value
  };
}

test('seeded purchase orders have unique, positive lines and valid dates', () => {
  assert.equal(new Set(purchaseOrders.map((order) => order.id)).size, purchaseOrders.length);
  for (const order of purchaseOrders) {
    assert.ok(Number.isFinite(Date.parse(order.deliveryDate)));
    assert.ok(order.supplier && order.location && order.dock);
    assert.ok(order.lines.length > 0);
    assert.equal(new Set(order.lines.map((line) => line.id)).size, order.lines.length);
    assert.ok(order.lines.every((line) => line.expected > 0 && line.sku && line.unit));
  }
  assert.equal(findPurchaseOrderLine('PO-1024', 'BOX-100').expected, 100);
  assert.equal(findPurchaseOrder('PO-1024').supplier, 'ABC Suppliers');
  assert.equal(findPurchaseOrder('PO-unknown'), null);
});

test('creates, retrieves, summarizes and updates only status/notes', () => {
  const storage = memoryStorage();
  const incident = createIncident({ id: 'INC-QA', po: 'PO-1024', expected: 100, received: 95, damaged: 8, missing: 5, usable: 87, transcript: 'Expected 100, received 95, damaged 8', status: 'Resolved' }, storage);
  assert.equal(incident.status, 'Open');
  assert.deepEqual(summarizeIncidents(readIncidents(storage)), { total: 1, open: 1, resolved: 0, missing: 5, damaged: 8 });
  const updated = updateIncident('INC-QA', { status: 'Resolved', notes: 'Supplier notified.' }, storage);
  assert.deepEqual({ status: updated.status, notes: updated.notes, damaged: updated.damaged, transcript: updated.transcript }, { status: 'Resolved', notes: 'Supplier notified.', damaged: 8, transcript: 'Expected 100, received 95, damaged 8' });
  assert.deepEqual(summarizeIncidents(readIncidents(storage)), { total: 1, open: 0, resolved: 1, missing: 5, damaged: 8 });
  assert.equal(updateIncident('missing-id', { notes: 'No-op' }, storage), null);
  assert.equal(storage.raw() !== null && INCIDENT_STORAGE_KEY.length > 0, true);
});

test('stores report context and returns the same incident for a duplicate submission key', () => {
  const storage = memoryStorage();
  const report = {
    submissionKey: 'submission-once', po: 'PO-1024', supplier: 'ABC Suppliers', poLineId: 'BOX-100',
    sku: 'BOX-100', itemName: 'Cardboard Boxes', unit: 'boxes', expected: 100, received: 95,
    missing: 5, damaged: 8, usable: 87, employee: 'Asha Rao',
    transcript: 'We expected one hundred boxes, but only 95 came. Eight are damaged.',
    reviewedTranscript: 'We expected 100 boxes, but only 95 arrived. Eight are damaged.',
    transcriptSource: 'voice'
  };
  const first = createIncident(report, storage);
  const repeated = createIncident(report, storage);
  const saved = readIncidents(storage);
  assert.equal(saved.length, 1);
  assert.equal(repeated.id, first.id);
  assert.equal(first.po, 'PO-1024');
  assert.equal(first.supplier, 'ABC Suppliers');
  assert.equal(first.itemName, 'Cardboard Boxes');
  assert.equal(first.employee, 'Asha Rao');
  assert.equal(first.transcript, report.transcript);
  assert.equal(first.reviewedTranscript, report.reviewedTranscript);
  assert.equal(first.transcriptSource, 'voice');
  assert.equal(first.status, 'Open');
  assert.deepEqual({ expected: first.expected, received: first.received, missing: first.missing, damaged: first.damaged, usable: first.usable }, { expected: 100, received: 95, missing: 5, damaged: 8, usable: 87 });
  assert.deepEqual(summarizeIncidents(saved), { total: 1, open: 1, resolved: 0, missing: 5, damaged: 8 });
  assert.match(first.id, /^INC-/);
  assert.ok(Number.isFinite(Date.parse(first.createdAt)));
});

test('manager ordering keeps open incidents ahead of resolved and newest first within each status', () => {
  const incidents = [
    { id: 'resolved-new', status: 'Resolved', createdAt: '2026-11-30T10:00:00Z' },
    { id: 'open-old', status: 'Open', createdAt: '2026-11-29T10:00:00Z' },
    { id: 'open-new', status: 'Open', createdAt: '2026-11-30T09:00:00Z' },
    { id: 'resolved-old', status: 'Resolved', createdAt: '2026-11-28T10:00:00Z' }
  ];
  assert.deepEqual(prioritizeIncidents(incidents).map(({ id }) => id), ['open-new', 'open-old', 'resolved-new', 'resolved-old']);
  assert.deepEqual(incidents.map(({ id }) => id), ['resolved-new', 'open-old', 'open-new', 'resolved-old']);
});

test('does not treat corrupt saved data as an empty incident list', () => {
  assert.throws(() => readIncidents(memoryStorage('{broken')), IncidentStorageError);
});

test('reports storage failures instead of pretending a save succeeded', () => {
  const unavailable = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } };
  assert.throws(() => readIncidents(unavailable), IncidentStorageError);
  assert.throws(() => createIncident({ id: 'INC-FAIL' }, { getItem: () => null, setItem() { throw new Error('quota'); } }), IncidentStorageError);
});
