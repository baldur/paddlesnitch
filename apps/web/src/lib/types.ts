// Shared track/geometry types now live in @paddlesnitch/timing (monorepo
// package extraction). Re-exported here so existing `@/lib/types` imports across
// the app resolve unchanged. See docs/features/platform-monorepo.md.
export * from '@paddlesnitch/timing/types'
// Platform identity types live in @paddlesnitch/core.
export type { AuthUser } from '@paddlesnitch/core/types'

// The stored records are defined once, in the data model (docs/features/data-model.md);
// the names below are the ones the app has always used.
import type { Course, Trial, LeaderboardRow, Group } from '@paddlesnitch/core/model'
export type { Visibility, Participation, JoinPolicy, JoinRequest, GroupInvitation, TosConsent } from '@paddlesnitch/core/model'

// Visibility scope. Phase 1 added public / private; phase 4 added `group`
// (visibility tied to a group's members + admins + owner). `visibleToGroupId`
// MUST be set when visibility === 'group' and absent otherwise.

export type CourseMetadata = Course

// `participation` controls WHO can submit a trace once they can view the trial
// (phase 3):
//   members      — any member of the trial's group (or an invitee). New default.
//   invitational — only users in `invitedUserIds`.
//   public       — anyone who can view the trial (the escape hatch for open
//                  community races).
// The organiser (creator / group admin) can always submit regardless.
// Legacy note: pre-phase-3 trials stored `'open'`, which is treated as `public`
// at read time and migrated by scripts/migrate-participation-open-to-public.ts.

export type TrialMetadata = Trial

// Boat classes + crew/seat model now live in @paddlesnitch/core (shared with the
// analysis app). Re-exported here so existing `@/lib/types` imports across att
// resolve unchanged. See docs/features/platform-monorepo.md.
export type { KayakClass, SculClass, SweepClass, BoatClass, Seat, CrewMember } from '@paddlesnitch/core/types'
export { BOAT_CLASSES, BOAT_CLASS_INFO, isBoatClass, expectedSeats, seatLabel, validateCrew } from '@paddlesnitch/core/types'

export type LeaderboardEntry = LeaderboardRow

// EntryConditions moved to @paddlesnitch/timing/types (re-exported at top of
// this file). AuthUser moved to
// @paddlesnitch/core/types (re-exported at top of this file).

// ---------------------------------------------------------------------------
// Groups (phase 4)
// ---------------------------------------------------------------------------
//
// A group is an org / community / team that can scope a course or trial's
// visibility to its members. Ownership semantics:
//   - exactly one owner (the creator until explicit transfer)
//   - zero or more admins (can manage on behalf of the group, can NOT
//     transfer ownership or delete)
//   - zero or more members (can see group-visibility resources, can submit
//     to group-scoped trials, can NOT manage anything)
//
// Stored at groups/{groupId}/metadata.json. Reverse index per user lives at
// users/{userId}/groups.json — see src/lib/groups.ts.

export type GroupMetadata = Group


// A self-serve request to join a group (phase 4). Stored at
// groups/{groupId}/join-requests/{id}.json. Auto-accepted instantly when the
// group's joinPolicy is 'open' (so a pending record never persists in that
// case); otherwise it sits 'pending' until an admin approves or declines.

// Stored at groups/{groupId}/invitations/{invitationId}.json (resolved invites
// for users who already have an account) and at
// pending-invitations/groups/{emailHash}/{invitationId}.json (unresolved
// invites that fire on signup).
//
// Pre-signup invites resolve themselves when the matching email signs up.

// ---------------------------------------------------------------------------
// Terms of Service (phase 5)
// ---------------------------------------------------------------------------

// Bumped manually when legal/tos-{version}.md gets a material change.
// Signed-in users see a re-accept gate on their next request until they
// accept the new version.
export const CURRENT_TOS_VERSION = '002'

// Persisted per-user at users/{userId}/tos-consent.json. A user with no
// record at all has never accepted any ToS version (a pre-existing
// account from before phase 5 ships, for example).
