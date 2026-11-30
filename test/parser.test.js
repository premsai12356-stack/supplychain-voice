import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDiscrepancy, reconcileReceivedQuantity, validateQuantities } from '../src/parser.js';

test('extracts the intended PO-1024 values from all built-in samples', () => {
  const samples = [
    'We expected 100 boxes from ABC Suppliers, but only 95 arrived. Eight of them are damaged.',
    'అంచనా 100 units, అందినవి 95 units, damaged 8. ఐదు units missing.',
    'ऑर्डर 100 units था, मिले 95 units, damaged 8. पांच units कम हैं.'
  ];
  for (const transcript of samples) {
    const values = extractDiscrepancy(transcript);
    assert.deepEqual({ expected: values.expected, received: values.received, damaged: values.damaged }, { expected: 100, received: 95, damaged: 8 });
    assert.deepEqual(values.ambiguities, []);
    assert.deepEqual(validateQuantities(values), { valid: true, errors: [], missing: 5, overage: 0, usable: 87 });
  }
});

test('extracts quantities after common filler and flags conflicting repetitions', () => {
  const parsed = extractDiscrepancy('Expected quantity was 100, received 95, damaged 8. Actually received 96.');
  assert.deepEqual({ expected: parsed.expected, received: parsed.received, damaged: parsed.damaged }, { expected: 100, received: null, damaged: 8 });
  assert.deepEqual(parsed.ambiguities, [{ field: 'received', candidates: [95, 96] }]);
  assert.equal(extractDiscrepancy('Wrong item received instead of the ordered gasket.').wrongItemMentioned, true);
  assert.deepEqual({ ...extractDiscrepancy('Some cartons were short.') }, { expected: null, received: null, damaged: null, missing: null, ambiguities: [], wrongItemMentioned: false });
});

test('does not guess when one field contains alternative quantities', () => {
  const parsed = extractDiscrepancy('Expected 100, received either 95 or 96, damaged 8.');
  assert.equal(parsed.received, null);
  assert.deepEqual(parsed.ambiguities, [{ field: 'received', candidates: [95, 96] }]);
  assert.equal(extractDiscrepancy('Expected 100, received 95 and damaged 8.').received, 95);
});

test('recognizes natural quantity phrases without assigning unlabeled fragments', () => {
  const cases = [
    ['We expected 100 boxes, but only 95 arrived.', { expected: 100, received: 95, damaged: null, missing: null }],
    ['Only 95 boxes came.', { expected: null, received: 95, damaged: null, missing: null }],
    ['Ten are missing.', { expected: null, received: null, damaged: null, missing: 10 }],
    ['Eight are damaged.', { expected: null, received: null, damaged: 8, missing: null }],
    ['We received ninety-five, and eight were damaged.', { expected: null, received: 95, damaged: 8, missing: null }],
    ['Received 42 boxes, 3 damaged.', { expected: null, received: 42, damaged: 3, missing: null }]
  ];
  for (const [transcript, expected] of cases) {
    const parsed = extractDiscrepancy(transcript);
    assert.deepEqual({ expected: parsed.expected, received: parsed.received, damaged: parsed.damaged, missing: parsed.missing }, expected, transcript);
    assert.deepEqual(parsed.ambiguities, [], transcript);
  }
  assert.deepEqual({ received: extractDiscrepancy('10 r').received, damaged: extractDiscrepancy('10 r').damaged, missing: extractDiscrepancy('10 r').missing }, { received: null, damaged: null, missing: null });
});

test('flags contradictions and exposes any received quantity inferred from a reported missing count', () => {
  const missingOnly = extractDiscrepancy('Ten are missing.');
  assert.deepEqual(reconcileReceivedQuantity(missingOnly, 100), { received: 90, inferred: true, conflict: null });
  const consistent = extractDiscrepancy('We expected 100, received 95, five are missing.');
  assert.deepEqual(reconcileReceivedQuantity(consistent, 100), { received: 95, inferred: false, conflict: null });
  const conflict = extractDiscrepancy('We expected 100, received 95, ten are missing.');
  assert.deepEqual(reconcileReceivedQuantity(conflict, 100), { received: null, inferred: false, conflict: [95, 90] });
  const alternatives = extractDiscrepancy('Received 95, maybe 90 boxes.');
  assert.equal(alternatives.received, null);
  assert.deepEqual(alternatives.ambiguities, [{ field: 'received', candidates: [95, 90] }]);
  const approximate = extractDiscrepancy('We received 95 boxes, and damaged or around seven boxes.');
  assert.equal(approximate.received, 95);
  assert.equal(approximate.damaged, null);
  assert.deepEqual(approximate.ambiguities, [{ field: 'damaged', candidates: [7], approximate: true }]);
});

test('rejects damaged quantity greater than received', () => {
  assert.equal(validateQuantities({ expected: 100, received: 5, damaged: 8 }).valid, false);
});

test('rejects negative, fractional and zero-expected quantities', () => {
  assert.equal(validateQuantities({ expected: 100, received: 95.5, damaged: 0 }).valid, false);
  assert.equal(validateQuantities({ expected: 100, received: 95, damaged: -1 }).valid, false);
  assert.equal(validateQuantities({ expected: 0, received: 0, damaged: 0 }).valid, false);
});

test('accepts and reports over-delivery as a discrepancy', () => {
  assert.deepEqual(validateQuantities({ expected: 100, received: 105, damaged: 8 }), { valid: true, errors: [], missing: 0, overage: 5, usable: 97 });
  assert.deepEqual(validateQuantities({ expected: 100, received: 100, damaged: 0 }), { valid: true, errors: [], missing: 0, overage: 0, usable: 100 });
  assert.deepEqual(validateQuantities({ expected: 100, received: 8, damaged: 8 }), { valid: true, errors: [], missing: 92, overage: 0, usable: 0 });
});
