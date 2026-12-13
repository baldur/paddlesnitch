// Everything the system holds about one user, as the "Download my data" file
// (GDPR Art. 15 + 20). Shared by the direct download and the large-account
// path (app/api/account/export/route.ts).
import { nanoid } from 'nanoid'
import { putObject, presignGetUrl, deletePrefix } from '@/lib/storage'
import { getProfileRecord } from '@/lib/profile'
import { getUserContact } from '@/lib/contact'
import { getTosConsent } from '@/lib/tos'
import { getEmailProof } from '@/lib/email-proven'
import { getLegacyStravaLink, getLegacyStravaPrefs } from '@/lib/strava-legacy'
import { getGameKit } from '@paddlesnitch/core/games'
import { findUserBySub } from '@/lib/cognito'
import { getUserGroupIds, getGroup, groupRoleOf } from '@/lib/groups'
import { listSessions, getAthleteProfile } from '@paddlesnitch/analysis/analysis-store'
import { exportUserDevices } from '@paddlesnitch/core/devices'
import { exportBuddies } from '@paddlesnitch/core/buddies'
import { listFeedbackContactsForUser } from '@/lib/feedback-contacts'
import { getBetaApplication } from '@/lib/beta-signups'
import type { AuthUser } from '@paddlesnitch/core/types'
import { listTrials, listCourses } from '@/lib/catalogue'
import { listUserEntries, listUserFailedUploads } from '@paddlesnitch/core/entry-store'
import { listSavedSections } from '@paddlesnitch/analysis/saved-sections'
import { listPlans } from '@paddlesnitch/waterways/plan-store'
import { listMyFlags, listMyPortages } from '@paddlesnitch/waterways/portage-store'
import { myGameTimes } from '@paddlesnitch/core/games'

export async function buildAccountExport(user: AuthUser) {
  // Courses the user owns.
  const ownedCourses = (await listCourses()).filter(c => c.adminUserId === user.id)

  // Trials the user owns.
  const ownedTrials = (await listTrials()).filter(t => t.adminUserId === user.id)

  // Entries the user submitted (in any trial — owned or not).
  const submittedEntries = (await listUserEntries<Record<string, unknown>>(user.id)).map(e => e.entry)

  // Failed uploads the user submitted — GPS tracks of traces that didn't match
  // a course, retained for debugging.
  const failedUploads = await listUserFailedUploads<Record<string, unknown>>(user.id)

  // Paddles (with diary notes) and the coach's running profile of them.
  const paddles = await listSessions(user.id)
  const coachProfile = await getAthleteProfile(user.id)

  // Account records under users/{id}/. Strava was removed (2026-11), but an
  // account may still hold the old link until the one-off clean-up runs: the
  // tokens are credentials, so only the athlete id is exported.
  const strava = await getLegacyStravaLink(user.id)
  const stravaPrefs = await getLegacyStravaPrefs(user.id)
  const account = {
    profile: await getProfileRecord(user.id),
    contact: await getUserContact(user.id),
    termsAccepted: await getTosConsent(user.id),
    // When the account last proved it owns its email (#702).
    emailProven: await getEmailProof(user.id),
    ...(strava ? { strava: { connected: true, athleteId: strava.athleteId } } : {}),
    ...(stravaPrefs ? { stravaAutoImport: stravaPrefs } : {}),
    // The kayak game's paddler and boat.
    gameKit: await getGameKit(user.id),
    // Their times on the game's public leaderboards (#742).
    gameTimes: await myGameTimes(user.id),
    // Saved sections (#435): names and the gates you picked.
    sections: await listSavedSections(user.id),
    // River plans: the clicks, shape, start time and pace of each.
    plans: await listPlans(user.id),
    // Portage details added to Plan (published under CC0 with the display name).
    portages: await listMyPortages(user.id),
    // Portages they flagged as wrong (#915): which and when, never who else did.
    portageFlags: await listMyFlags(user.id),
  }

  const groups = (await Promise.all((await getUserGroupIds(user.id)).map(id => getGroup(id))))
    .filter((g): g is NonNullable<typeof g> => g !== null)
    .map(g => ({ id: g.id, name: g.name, role: groupRoleOf(g, user.id) }))

  // Trackers and the recordings they uploaded (metadata; the raw CSV files are
  // too large for one download and are available on request).
  const { trackers, recordings: trackerRecordings } = await exportUserDevices(user.id)

  return {
    exportedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      // Cognito also keeps the Google account's ID for an account that signs in with Google (#697).
      ...((await findUserBySub(user.id))?.google ? { signsInWithGoogle: true } : {}),
      ...((await findUserBySub(user.id))?.googleLinked ? { googleConnected: true } : {}),
    },
    ownedCourses,
    ownedTrials,
    submittedEntries,
    failedUploads,
    paddles,
    coachProfile,
    account,
    groups,
    trackers,
    trackerRecordings,
    // Buddies (ids), requests both ways, and whether buddies see your paddles.
    buddies: await exportBuddies(user.id),
    issueReports: await listFeedbackContactsForUser(user.id),
    // Keyed by email: only an address the account has proved is theirs (#713).
    betaApplication: user.emailVerified ? await getBetaApplication(user.email) : null,
    notes: [
      'This file contains all personal data paddlesnitch.com holds about you.',
      'Heart rate is never stored. Stroke rate is kept when your file has it.',
      'Raw tracker recordings are not included because of their size. Email privacy@paddlesnitch.com for a copy.',
      'Passwords are held by Amazon Cognito and are never exposed via this export.',
    ],
  }

}

export function exportFilename(user: AuthUser, now = new Date()) {
  return `paddlesnitch-data-${user.id}-${now.toISOString().slice(0, 10)}.json`
}

/**
 * Writes the export to the data bucket (exports/{userId}/, private, deleted
 * after a day by a lifecycle rule and by account erasure) and returns a link
 * to it, valid for five minutes. Locally the link points at the dev download
 * route instead of S3 (`origin` is this server), same shape.
 */
/** Erasure: deletes any prepared export files (a lifecycle rule also drops them daily). */
export async function eraseExports(userId: string): Promise<void> {
  await deletePrefix(`exports/${userId}/`)
}

export async function prepareExportDownload(user: AuthUser, origin: string): Promise<string> {
  const key = `exports/${user.id}/${nanoid()}.json`
  await putObject(key, JSON.stringify(await buildAccountExport(user), null, 2))
  return presignGetUrl(key, 300, origin, { downloadAs: exportFilename(user) })
}
