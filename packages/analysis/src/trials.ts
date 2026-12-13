// Bridge into the ATT time-trial data so a paddler can pick one of their own
// existing trial submissions and analyse it here — no re-upload (#159).
//
// Entries are shared storage, read through @paddlesnitch/core/entry-store.
// Only the signed-in user's OWN entries are ever listed or loaded, so this
// exposes nothing another paddler couldn't already download themselves.
import { listUserEntries, loadEntryTrace } from '@paddlesnitch/core/entry-store'
import { parseTrace } from '@paddlesnitch/timing/parse'
import type { TrackPoint } from '@paddlesnitch/timing/types'
import { getCourseRecord, getTrialRecord } from '@paddlesnitch/core/catalogue'

// Only the fields we read off the att-owned result.json / metadata.json — we
// deliberately don't import att's types (separate app).
type StoredEntry = {
  entryId: string
  filename: string
  raceDate?: string
  result: { startTimestamp?: string; totalElapsedSeconds?: number }
}
type TrialMeta = { name?: string; courseId?: string; date?: string }
type CourseMeta = { name?: string; distanceMetres?: number }

export type TrialEntrySummary = {
  entryId: string
  trialId: string
  trialName: string
  courseName: string
  paddledAt: string          // ISO — race date or the result's start timestamp
  filename: string
  distanceMetres?: number
  elapsedSeconds?: number
}

// nanoids only — guards the listKeys prefix/suffix matching against path tricks.
const ID = /^[\w-]+$/

// All of a user's time-trial entries, newest paddle first. Small scale → read
// each result.json (like the att entry + analysis-session listings do).
export async function listUserTrialEntries(userId: string): Promise<TrialEntrySummary[]> {
  if (!ID.test(userId)) return []
  const entries = await listUserEntries<StoredEntry>(userId)
  const trialMetaCache = new Map<string, TrialMeta | null>()
  const courseMetaCache = new Map<string, CourseMeta | null>()

  const summaries = await Promise.all(
    entries.map(async ({ ref: { trialId }, entry }): Promise<TrialEntrySummary | null> => {
      if (!trialMetaCache.has(trialId)) {
        trialMetaCache.set(trialId, await getTrialRecord<TrialMeta>(trialId))
      }
      const trial = trialMetaCache.get(trialId) ?? null
      const courseId = trial?.courseId
      let course: CourseMeta | null = null
      if (courseId) {
        if (!courseMetaCache.has(courseId)) {
          courseMetaCache.set(courseId, await getCourseRecord<CourseMeta>(courseId))
        }
        course = courseMetaCache.get(courseId) ?? null
      }
      const paddledAt = entry.raceDate || entry.result?.startTimestamp || trial?.date || ''
      return {
        entryId: entry.entryId,
        trialId,
        trialName: trial?.name ?? 'Time trial',
        courseName: course?.name ?? 'Course',
        paddledAt,
        filename: entry.filename,
        distanceMetres: course?.distanceMetres,
        elapsedSeconds: entry.result?.totalElapsedSeconds,
      }
    }),
  )
  return summaries
    .filter((s): s is TrialEntrySummary => !!s)
    .sort((a, b) => (b.paddledAt > a.paddledAt ? 1 : -1))
}

// The full parsed track for one of the user's entries, or null if the entry
// (or its raw trace) can't be found. Handles both raw uploads (parseTrace) and
// the trace.json snapshots of entries imported from Strava before it was
// removed (2026-11): { latlng, time (s from start), startDate }.
export async function loadTrialEntryTrack(
  userId: string,
  trialId: string,
  entryId: string,
): Promise<TrackPoint[] | null> {
  if (![userId, trialId, entryId].every(v => ID.test(v))) return null
  const trace = await loadEntryTrace({ trialId, userId, entryId })
  if (!trace) return null
  const { filename, body: buf } = trace

  if (filename.endsWith('.json')) {
    try {
      const snap = JSON.parse(buf.toString()) as {
        latlng?: [number, number][]; time?: number[]; startDate?: string
      }
      if (!snap.latlng || !snap.time || !snap.startDate) return null
      const start = new Date(snap.startDate).getTime()
      const n = Math.min(snap.latlng.length, snap.time.length)
      const track: TrackPoint[] = []
      for (let i = 0; i < n; i++) {
        track.push({ lat: snap.latlng[i][0], lng: snap.latlng[i][1], timestamp: new Date(start + snap.time[i] * 1000) })
      }
      return track.length >= 2 ? track : null
    } catch {
      return null
    }
  }

  // Copy into a fresh ArrayBuffer (Buffer.buffer may be a shared pool slab).
  const ab = new Uint8Array(buf).buffer
  const parsed = await parseTrace(filename, ab)
  return parsed.ok && parsed.track.length >= 2 ? parsed.track : null
}
