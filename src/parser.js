const numberWords = new Map([
  ['zero',0],['one',1],['two',2],['three',3],['four',4],['five',5],['six',6],['seven',7],['eight',8],['nine',9],['ten',10],
  ['eleven',11],['twelve',12],['thirteen',13],['fourteen',14],['fifteen',15],['sixteen',16],['seventeen',17],['eighteen',18],['nineteen',19],
  ['twenty',20],['thirty',30],['forty',40],['fifty',50],['sixty',60],['seventy',70],['eighty',80],['ninety',90],['ninety five',95],['one hundred',100],['hundred',100],
  ['पांच',5],['पाँच',5],['आठ',8],['पचानवे',95],['नब्बे',90],['सौ',100],
  ['ఐదు',5],['ఎనిమిది',8],['తొంభై ఐదు',95],['వంద',100]
]);
for (const [word, tens] of [['twenty',20],['thirty',30],['forty',40],['fifty',50],['sixty',60],['seventy',70],['eighty',80],['ninety',90]]) {
  for (const [unitWord, unit] of [['one',1],['two',2],['three',3],['four',4],['five',5],['six',6],['seven',7],['eight',8],['nine',9]]) {
    numberWords.set(`${word} ${unitWord}`, tens + unit);
  }
}
const wordAlternatives = [...numberWords.keys()].sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+')).join('|');
const quantityPattern = new RegExp(`(?:\\d+(?:\\.\\d+)?|(?<![\\p{L}])(?:${wordAlternatives})(?![\\p{L}]))`, 'iu');

function numberAfterLabel(text, end) {
  const rest = text.slice(end, end + 100);
  const boundary = rest.search(/[!?;\n]|(?<!\d)\.(?!\d)|,(?!\s*(?:or|either|maybe|perhaps|possibly)\b)/iu);
  const phrase = boundary < 0 ? rest : rest.slice(0, boundary);
  const matches = [...phrase.matchAll(new RegExp(quantityPattern.source, 'giu'))];
  if (!matches.length) return [];
  const valueOf = (match) => {
    const token = match[0].trim().toLocaleLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
    return /^\d/.test(token) ? Number(token) : numberWords.get(token) ?? null;
  };
  const first = matches[0];
  const second = matches[1];
  // When a speaker explicitly offers alternatives, don't silently choose the
  // first count. Other numbers in a clause (for example, "received 95 and
  // damaged 8") are not treated as competing values.
  const alternatives = second && /\b(?:or|either|between|to|maybe|perhaps|possibly)\b/iu.test(phrase.slice(first.index + first[0].length, second.index));
  return (alternatives ? matches : [first]).map(valueOf).filter((value) => value !== null);
}

function numberBeforeLabel(text, start) {
  const prior = text.slice(Math.max(0, start - 80), start);
  const boundary = prior.search(/[.!?;\n][^.!?;\n]*$/u);
  const phrase = boundary < 0 ? prior : prior.slice(boundary + 1);
  const matches = [...phrase.matchAll(new RegExp(quantityPattern.source, 'giu'))];
  if (!matches.length) return [];
  const valueOf = (match) => {
    const token = match[0].trim().toLocaleLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ');
    return /^\d/.test(token) ? Number(token) : numberWords.get(token) ?? null;
  };
  const last = matches.at(-1);
  const previous = matches.at(-2);
  const alternatives = previous && /\b(?:or|either|maybe|perhaps|possibly)\b/iu.test(phrase.slice(previous.index + previous[0].length, last.index));
  return (alternatives ? matches : [last]).map(valueOf).filter((value) => value !== null);
}

function extractField(text, labels) {
  const matches = [...text.matchAll(new RegExp(`(?<![\\p{L}])(?:${labels})(?![\\p{L}])`, 'giu'))];
  let approximate = false;
  const values = matches.flatMap((match) => {
    const end = match.index + match[0].length;
    const after = text.slice(end, end + 55);
    const before = text.slice(Math.max(0, match.index - 55), match.index);
    const afterClause = after.split(/[!?;,.\n]/u, 1)[0];
    if (/(?:around|about|approximately|roughly|nearly|लगभग|करीब|సుమారు|దాదాపు)/iu.test(afterClause) && quantityPattern.test(afterClause)
      || /(?:around|about|approximately|roughly|nearly|लगभग|करीब|సుమారు|దాదాపు)\s+(?:\d|[\p{L}])/iu.test(before)) approximate = true;
    const afterValues = numberAfterLabel(text, end);
    return afterValues.length ? afterValues : numberBeforeLabel(text, match.index);
  });
  const unique = [...new Set(values)];
  if (unique.length > 1 || (approximate && unique.length)) return { value: null, ambiguous: true, candidates: unique, approximate };
  return { value: unique[0] ?? null, ambiguous: false, candidates: unique };
}

export function extractDiscrepancy(transcript) {
  const text = String(transcript ?? '').toLocaleLowerCase();
  const fields = {
    expected: extractField(text, 'expected(?:\\s+quantity)?|ordered(?:\\s+quantity)?|అంచనా|ఆర్డర్|अपेक्षित|ऑर्डर'),
    received: extractField(text, 'received(?:\\s+quantity)?|receive|delivered|arrived|came|come|got|మొత్తం అందింది|అందినవి|ప్రాప్తం|प्राप्त|मिले|आए'),
    damaged: extractField(text, 'damaged(?:\\s+quantity)?|broken|defective|దెబ్బతిన్న|పాడైన|क्षतिग्रस्त|टूटे|खराब'),
    missing: extractField(text, 'missing(?:\\s+quantity)?|short|कम|తక్కువ|లోటు')
  };
  const ambiguities = Object.entries(fields).filter(([, result]) => result.ambiguous).map(([field, result]) => ({ field, candidates: result.candidates, ...(result.approximate ? { approximate: true } : {}) }));
  return {
    expected: fields.expected.value,
    received: fields.received.value,
    damaged: fields.damaged.value,
    missing: fields.missing.value,
    ambiguities,
    wrongItemMentioned: /wrong\s+(?:item|product)|different\s+(?:item|product)|गलत\s+(?:सामान|उत्पाद)|తప్పు\s+(?:వస్తువు|సరుకు)/iu.test(text)
  };
}

export function reconcileReceivedQuantity(parsed, poExpected) {
  if (parsed.missing === null || !Number.isInteger(poExpected)) return { received: parsed.received, inferred: false, conflict: null };
  if (parsed.ambiguities.some(({ field }) => field === 'received')) return { received: null, inferred: false, conflict: null };
  const fromMissing = poExpected - parsed.missing;
  if (parsed.received === null) return { received: fromMissing, inferred: true, conflict: null };
  if (parsed.received !== fromMissing) return { received: null, inferred: false, conflict: [parsed.received, fromMissing] };
  return { received: parsed.received, inferred: false, conflict: null };
}

export function validateQuantities({ expected, received, damaged }) {
  const errors = [];
  for (const [label, value] of Object.entries({ expected, received, damaged })) {
    if (!Number.isInteger(value) || value < 0) errors.push(`${label[0].toUpperCase()}${label.slice(1)} quantity must be a non-negative whole number.`);
  }
  if (errors.length) return { valid: false, errors, missing: null, overage: null, usable: null };
  if (expected === 0) errors.push('Expected quantity must be greater than zero.');
  if (damaged > received) errors.push('Damaged quantity cannot exceed the received quantity.');
  return {
    valid: errors.length === 0,
    errors,
    missing: Math.max(expected - received, 0),
    overage: Math.max(received - expected, 0),
    usable: Math.max(received - damaged, 0)
  };
}
