// Account erasure (GDPR Art. 17): everything keyed by the account ID. Run by
// DELETE /api/account, and again ~2.5 min later by the `erase-account-again` job
// (#814) to catch a write the old token made after its area was erased: while
// the erasure marker is 'pending', or up to a minute after 'done' on a server
// that cached the account as live (@paddlesnitch/core/erased CACHE_MS).
//
// Safe to run twice: every step deletes what it finds, and nothing is deleted
// by a key someone else may hold since (a handle or a Strava athlete is
// released only while its index still names this account). The sign-in
// account itself, the erasure marker and the email-keyed records are the
// route's job, not this.
//
// Each model module erases what it holds about the account, then a backstop
// clears anything left in the account's folder; this file never touches
// storage itself (model-layout.test.ts checks that every module with data
// under users/{id}/ is called here). Must stay flat in time: each module
// gathers keys in parallel and deletes in batches, never one call at a time
// (erasure-big-account.test.ts).
import { listTrialEntrants, eraseUserEntries } from '@paddlesnitch/core/entry-store'
import { eraseTrials, deleteCourseRecords } from '@paddlesnitch/core/catalogue'
import { rebuildLeaderboard } from '@/lib/leaderboard'
import { eraseExports } from '@/lib/account-export'
import { eraseProfile } from '@/lib/profile'
import { eraseLegacyStrava } from '@/lib/strava-legacy'
import { eraseContact } from '@/lib/contact'
import { eraseEmailProof } from '@/lib/email-proven'
import { eraseTosConsent } from '@/lib/tos'
import { eraseLinkSessions } from '@/lib/app-signin'
import { eraseSavedSections } from '@paddlesnitch/analysis/saved-sections'
import { removeUserFromAllGroups } from '@/lib/groups'
import { eraseFeedbackContactsForUser } from '@/lib/feedback-contacts'
import { eraseUserAnalysis } from '@paddlesnitch/analysis/analysis-store'
import { eraseUserDevices } from '@paddlesnitch/core/devices'
import { eraseDerived } from '@paddlesnitch/core/derived'
import { listTrials, listCourses } from '@/lib/catalogue'
import { eraseBuddies } from '@paddlesnitch/core/buddies'
import { erasePlanDemand, erasePlans } from '@paddlesnitch/waterways/plan-store'
import { erasePortages, PORTAGE_FLAG_FOLDER } from '@paddlesnitch/waterways/portage-store'
import { eraseUserFolderLeftovers } from '@paddlesnitch/core/user-folder'
import { eraseGameTimes, eraseGameKit } from '@paddlesnitch/core/games'
import { erasureState, CACHE_MS } from '@paddlesnitch/core/erased'

/**
 * Deletes everything stored under or about this account ID. `athleteIds`:
 * Strava athletes known only from outside the data (the placeholder email of an
 * account made with Strava), released if their index still names this account.
 */
export async function eraseAccountData(userId: string, { athleteIds = [] }: { athleteIds?: number[] } = {}): Promise<void> {
  // 1. Courses they created (deleted after step 5 if nothing still uses them).
  const createdCourses = (await listCourses()).filter(c => c.adminUserId === userId && !c.groupId)

  // 2. Trials they created that can go whole: no group owns them, and no one
  //    else has an entry in them. Everything else just loses this user's
  //    entries in step 4.
  const trials = await listTrials()
  const ownedTrialIds = new Set<string>()
  await Promise.all(trials.map(async t => {
    if (t.adminUserId !== userId || t.groupId) return
    const entrants = await listTrialEntrants(t.id)
    entrants.delete(userId)
    if (entrants.size === 0) ownedTrialIds.add(t.id)
  }))

  // 3–4. Trials they own outright go whole (metadata, leaderboard, all
  //    entries by anyone). In every other trial, only their own entries and
  //    failed-upload diagnostics go; the trials that lost an entry get their
  //    leaderboard rebuilt. Both delete in batches: one call at a time, a
  //    well-used account ran past the server's 30 s limit and stopped halfway
  //    (tests/erasure-big-account.test.ts).
  await eraseTrials([...ownedTrialIds])
  const trialsWithUserEntries = await eraseUserEntries(userId, trials.map(t => t.id).filter(id => !ownedTrialIds.has(id)))

  // 5. Rebuild leaderboards for trials we trimmed (not the ones we wiped).
  await Promise.all([...trialsWithUserEntries].map(trialId => rebuildLeaderboard(trialId)))

  // 6. Delete the courses they created that no group owns and no remaining
  //    trial runs on (a kept trial keeps its course).
  const keptTrialCourses = new Set(
    trials.filter(t => !ownedTrialIds.has(t.id)).map(t => t.courseId),
  )
  await deleteCourseRecords(createdCourses.filter(c => !keptTrialCourses.has(c.id)).map(c => c.id))

  // 6a. Everything else stored about them, each by the module that owns it.
  //     Independent of each other, so in parallel.
  await Promise.all([
    eraseUserAnalysis(userId),
    eraseUserDevices(userId),
    // Everything worked out from their data (docs/features/performance.md).
    eraseDerived(userId),
    // Prepared "Download my data" files (a lifecycle rule also drops them daily).
    eraseExports(userId),
    // Both sides of every buddy friendship, requests to and from them, their invite link.
    eraseBuddies(userId),
    // Their plans and the links to them.
    erasePlans(userId),
    // Which locks their plans pass (kept for ranking the gaps; plans/demand/).
    erasePlanDemand(userId),
    // Portage details they added, and their flags on others' (#915).
    erasePortages(userId),
    eraseSavedSections(userId),
    removeUserFromAllGroups(userId),
    eraseFeedbackContactsForUser(userId),
    // Strava was removed (2026-11). Until the one-off clean-up
    // (scripts/strava-shutdown.ts) has run, an account may still have the old
    // users/{id}/strava.json and a strava-athletes/{athleteId}.json index
    // pointing at it (the athlete id is in that file, or in the placeholder
    // email of an account made with Strava).
    eraseLegacyStrava(userId, athleteIds),
    // Frees a claimed vanity handle while it still names them, then the settings.
    eraseProfile(userId),
    eraseContact(userId),
    eraseEmailProof(userId),
    eraseTosConsent(userId),
    eraseLinkSessions(userId),
    eraseGameKit(userId),
  ])
  // 7. The backstop: anything still in their account folder, such as a kind of
  //    data the code no longer names. Not their portage-flag index: an entry
  //    written since erasePortages listed it must last until the second pass
  //    finds its flag (#915).
  await eraseUserFolderLeftovers(userId, [PORTAGE_FLAG_FOLDER])
}

/** A server request is cut off after this. */
const REQUEST_LIMIT_MS = 30_000
/**
 * How long after DELETE starts the second pass may run. The last write the old
 * token can make starts on a server that read 'none' just before the delete
 * began and kept it for CACHE_MS, and runs up to the request limit; then a
 * minute's margin.
 */
export const ERASE_AGAIN_AFTER_MS = CACHE_MS + REQUEST_LIMIT_MS + 60_000

/**
 * The `erase-account-again` job's payload: the account ID only. The email-keyed
 * records are not swept again: the beta form is open to anyone, and a Connect
 * Google note runs out in 10 minutes and a lifecycle rule removes it.
 */
export type EraseAgainPayload = { userId: string }

/**
 * The second pass (#814). Runs only once the delete finished ('done'): a
 * 'pending' marker by now is a delete that failed, and no marker is a live
 * account (or one deleted over two days ago), so it does nothing. Safe to run
 * twice.
 */
export async function eraseAccountAgain({ userId }: EraseAgainPayload): Promise<void> {
  if ((await erasureState(userId)) !== 'done') return
  await eraseAccountData(userId)
  await eraseGameTimes(userId)
}
