import { getJson, deleteObject, deleteObjects } from '@/lib/storage'

// What's left of Strava, which was removed (2026-11). Until the one-off
// clean-up (scripts/strava-shutdown.ts) has run, an account may still hold the
// old link (users/{id}/strava.json, strava-prefs.json) and a
// strava-athletes/{athleteId}.json index pointing at it. This module is the
// only one that knows those keys. Account erasure wipes users/{id}/ itself.

const linkKey = (userId: string) => `users/${userId}/strava.json`
const prefsKey = (userId: string) => `users/${userId}/strava-prefs.json`
const athleteKey = (athleteId: number) => `strava-athletes/${athleteId}.json`

/** The old Strava link, if any (holds tokens: only the athlete id may leave). */
export const getLegacyStravaLink = (userId: string) => getJson<{ athleteId?: number }>(linkKey(userId))

/** The old auto-import preference, if any. */
export const getLegacyStravaPrefs = (userId: string) => getJson(prefsKey(userId))

/**
 * Drops each strava-athletes index that still names this account (the athlete
 * ids given, known from outside the data such as a placeholder email, and the
 * one in the old link), then the old link and preference files.
 */
export async function eraseLegacyStrava(userId: string, athleteIds: number[] = []): Promise<void> {
  const athletes = new Set<number>(athleteIds)
  const link = await getLegacyStravaLink(userId)
  if (link?.athleteId) athletes.add(link.athleteId)
  for (const id of athletes) {
    if ((await getJson<{ userId?: string }>(athleteKey(id)))?.userId === userId) await deleteObject(athleteKey(id))
  }
  await deleteObjects([linkKey(userId), prefsKey(userId)])
}
