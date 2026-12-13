// Where time-trial entries and failed uploads are stored. This module is the
// only one that knows these keys:
//
//   trials/{trialId}/entries/{userId}/{entryId}/result.json   the result
//   trials/{trialId}/entries/{userId}/{entryId}/trace.*       the parsed track
//   trials/{trialId}/failed-uploads/{userId}/{id}/diagnostic.json
//   entry-ids/{entryId}.json → { trialId, userId }             permalink index
//
// Callers get records and EntryRefs, never keys. Server-only. Records are
// untyped here (the entry type belongs to the app): pass the type you expect.
import { getJson, putJson, getObject, putObject, listKeys, deleteObjects } from './storage'
import { listTrialIds } from './catalogue'

/** Which entry: the three ids that place it. */
export type EntryRef = { trialId: string; userId: string; entryId: string }

const entryFolder = (r: EntryRef) => `trials/${r.trialId}/entries/${r.userId}/${r.entryId}`
const resultKey = (r: EntryRef) => `${entryFolder(r)}/result.json`
const trialEntriesPrefix = (trialId: string) => `trials/${trialId}/entries/`
const userEntriesPrefix = (trialId: string, userId: string) => `trials/${trialId}/entries/${userId}/`
const userFailedPrefix = (trialId: string, userId: string) => `trials/${trialId}/failed-uploads/${userId}/`
const trialFailedPrefix = (trialId: string) => `trials/${trialId}/failed-uploads/`
const indexKey = (entryId: string) => `entry-ids/${entryId}.json`

const RESULT = /^trials\/([^/]+)\/entries\/([^/]+)\/([^/]+)\/result\.json$/
function refOf(key: string): EntryRef | null {
  const m = RESULT.exec(key)
  return m ? { trialId: m[1], userId: m[2], entryId: m[3] } : null
}

async function readResults<T>(keys: string[]): Promise<{ ref: EntryRef; entry: T }[]> {
  const refs = keys.map(refOf).filter((r): r is EntryRef => r !== null)
  const out: { ref: EntryRef; entry: T }[] = []
  const records = await Promise.all(refs.map(r => getJson<T>(resultKey(r))))
  records.forEach((entry, i) => { if (entry !== null) out.push({ ref: refs[i], entry }) })
  return out
}

/** Stores a new entry: its parsed track, its result and its permalink index. */
export async function saveEntryRecord<T>(ref: EntryRef, entry: T, traceCsv: string): Promise<void> {
  await putObject(`${entryFolder(ref)}/trace.csv`, traceCsv)
  await putJson(resultKey(ref), entry)
  await putJson(indexKey(ref.entryId), { trialId: ref.trialId, userId: ref.userId })
}

/** Replaces an existing entry's result (e.g. its note). */
export async function updateEntryRecord<T>(ref: EntryRef, entry: T): Promise<void> {
  await putJson(resultKey(ref), entry)
}

/** One entry's result, or null. */
export function getEntryRecord<T>(ref: EntryRef): Promise<T | null> {
  return getJson<T>(resultKey(ref))
}

/**
 * Where an entry is, from its id alone (the permalink, #105). Entries from
 * before the index (#409) are found by listing every trial once, then indexed.
 */
export async function findEntryRef(entryId: string): Promise<EntryRef | null> {
  if (!/^[\w-]+$/.test(entryId)) return null
  const indexed = await getJson<{ trialId: string; userId: string }>(indexKey(entryId))
  if (indexed) return { ...indexed, entryId }
  let ref: EntryRef | null = null
  for (const trialId of await listTrialIds()) {
    const key = (await listKeys(trialEntriesPrefix(trialId))).find(k => refOf(k)?.entryId === entryId)
    if (key) { ref = refOf(key); break }
  }
  if (!ref) return null
  await putJson(indexKey(entryId), { trialId: ref.trialId, userId: ref.userId })
  return ref
}

/** Every entry result in a trial. */
export async function listTrialEntries<T>(trialId: string): Promise<T[]> {
  return (await readResults<T>(await listKeys(trialEntriesPrefix(trialId)))).map(r => r.entry)
}

/** True when anyone has an entry in this trial. */
export async function trialHasEntries(trialId: string): Promise<boolean> {
  return (await listKeys(trialEntriesPrefix(trialId))).some(k => refOf(k) !== null)
}

/** The users with anything stored under this trial's entries. */
export async function listTrialEntrants(trialId: string): Promise<Set<string>> {
  return new Set((await listKeys(trialEntriesPrefix(trialId))).map(k => k.split('/')[3]))
}

/** Every entry `userId` has submitted, in any trial, with where it is. */
export async function listUserEntries<T>(userId: string): Promise<{ ref: EntryRef; entry: T }[]> {
  const perTrial = await Promise.all((await listTrialIds()).map(id => listKeys(userEntriesPrefix(id, userId))))
  return readResults<T>(perTrial.flat())
}

/** The parsed track stored with an entry (trace.csv, or an older trace.*). */
export async function loadEntryTrace(ref: EntryRef): Promise<{ filename: string; body: Buffer } | null> {
  const key = (await listKeys(`${entryFolder(ref)}/`)).find(k => k.includes('/trace.'))
  if (!key) return null
  const body = await getObject(key)
  return body ? { filename: key.split('/').pop() ?? 'trace', body } : null
}

/**
 * Keeps the full track and course of an upload that didn't match the course,
 * so the failure can be reproduced offline (#66).
 */
export async function saveFailedUpload(trialId: string, userId: string, failureId: string, diagnostic: Record<string, unknown>): Promise<void> {
  await putJson(`${userFailedPrefix(trialId, userId)}${failureId}/diagnostic.json`, diagnostic)
}

/** Every failed upload `userId` left, in any trial. */
export async function listUserFailedUploads<T>(userId: string): Promise<T[]> {
  const perTrial = await Promise.all((await listTrialIds()).map(id => listKeys(userFailedPrefix(id, userId))))
  const records = await Promise.all(perTrial.flat().filter(k => k.endsWith('/diagnostic.json')).map(k => getJson<T>(k)))
  return records.filter((r): r is Awaited<T> => r !== null) as T[]
}

/**
 * Deletes `userId`'s entries and failed uploads in these trials, and their
 * permalink index. Returns the trials that lost an entry (their leaderboards
 * need rebuilding). One batch delete: per-trial calls ran past the server's
 * time limit for a well-used account.
 */
export async function eraseUserEntries(userId: string, trialIds: string[]): Promise<Set<string>> {
  const trimmed = new Set<string>()
  const keys: string[] = []
  await Promise.all(trialIds.map(async trialId => {
    const [entryKeys, failedKeys] = await Promise.all([
      listKeys(userEntriesPrefix(trialId, userId)),
      listKeys(userFailedPrefix(trialId, userId)),
    ])
    keys.push(...entryKeys, ...failedKeys)
    if (entryKeys.length > 0) trimmed.add(trialId)
  }))
  await deleteObjects(keys)
  await deleteObjects(keys.map(refOf).filter((r): r is EntryRef => r !== null).map(r => indexKey(r.entryId)))
  return trimmed
}

/** Deletes every entry and failed upload in these trials, by anyone, and their index. */
export async function eraseTrialEntries(trialIds: string[]): Promise<void> {
  const keys = (await Promise.all(trialIds.flatMap(id => [listKeys(trialEntriesPrefix(id)), listKeys(trialFailedPrefix(id))]))).flat()
  await deleteObjects(keys)
  await deleteObjects(keys.map(refOf).filter((r): r is EntryRef => r !== null).map(r => indexKey(r.entryId)))
}
