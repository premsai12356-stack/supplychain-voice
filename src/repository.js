export const INCIDENT_STORAGE_KEY = 'supplychain-voice-incidents-v1';

export class IncidentStorageError extends Error {
  constructor(action, cause) {
    super(`Incident data could not be ${action}. Browser storage may be unavailable or invalid.`, { cause });
    this.name = 'IncidentStorageError';
  }
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch (error) {
    throw new IncidentStorageError('read', error);
  }
  throw new IncidentStorageError('read', new Error('localStorage is unavailable'));
}

export function readIncidents(storage) {
  const store = resolveStorage(storage);
  try {
    const raw = store.getItem(INCIDENT_STORAGE_KEY);
    if (raw === null) return [];
    const incidents = JSON.parse(raw);
    if (!Array.isArray(incidents) || incidents.some((item) => !item || typeof item !== 'object' || typeof item.id !== 'string')) {
      throw new Error('Stored incident data has an invalid shape');
    }
    return incidents;
  } catch (error) {
    throw new IncidentStorageError('read', error);
  }
}

export function writeIncidents(incidents, storage) {
  const store = resolveStorage(storage);
  try {
    store.setItem(INCIDENT_STORAGE_KEY, JSON.stringify(incidents));
  } catch (error) {
    throw new IncidentStorageError('saved', error);
  }
}

function createId() {
  return `INC-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`;
}

export function createIncident(data, storage) {
  const incidents = readIncidents(storage);
  if (data.submissionKey) {
    const existing = incidents.find((incident) => incident.submissionKey === data.submissionKey);
    if (existing) return existing;
  }
  const incident = { ...data, id: data.id ?? createId(), status: 'Open', notes: '', createdAt: data.createdAt ?? new Date().toISOString() };
  writeIncidents([incident, ...incidents], storage);
  return incident;
}

export function updateIncident(id, changes, storage) {
  if (!['Open', 'Resolved'].includes(changes.status) && changes.status !== undefined) throw new TypeError('Status must be Open or Resolved.');
  if (changes.notes !== undefined && typeof changes.notes !== 'string') throw new TypeError('Notes must be text.');
  const incidents = readIncidents(storage);
  const index = incidents.findIndex((incident) => incident.id === id);
  if (index < 0) return null;
  const updated = incidents.map((incident) => incident.id === id ? { ...incident, ...changes } : incident);
  writeIncidents(updated, storage);
  return updated[index];
}

export function summarizeIncidents(incidents) {
  return incidents.reduce((summary, incident) => ({
    total: summary.total + 1,
    open: summary.open + (incident.status === 'Resolved' ? 0 : 1),
    resolved: summary.resolved + (incident.status === 'Resolved' ? 1 : 0),
    missing: summary.missing + (Number.isFinite(incident.missing) ? incident.missing : 0),
    damaged: summary.damaged + (Number.isFinite(incident.damaged) ? incident.damaged : 0)
  }), { total: 0, open: 0, resolved: 0, missing: 0, damaged: 0 });
}

export function prioritizeIncidents(incidents) {
  return [...incidents].sort((a, b) => {
    const statusOrder = Number(a.status === 'Resolved') - Number(b.status === 'Resolved');
    const aTime = Date.parse(a.createdAt) || 0;
    const bTime = Date.parse(b.createdAt) || 0;
    return statusOrder || bTime - aTime;
  });
}
