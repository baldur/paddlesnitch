// The data model: one definition of each kind of record the platform keeps,
// shared by the server, the website and the phone apps
// (docs/features/data-model.md).
//
// - The server's types come from here (`type Course = z.infer<…>`), so a
//   record has one shape everywhere: the model module that stores it, the
//   pages that show it, and the packages that read it.
// - `pnpm mobile:contract` writes these as JSON Schema into
//   mobile/contract/model/, with model.json naming each entity's key, what it
//   refers to, and which fields only some people may see. The apps generate
//   their local storage types from that, never from this file.
//
// Not validated at runtime: stored records go back years and some lack fields
// the types now have. The type checks at the bottom keep these schemas and the
// timing and boat-class types in step. Pure (no storage): safe in any bundle.
import { z } from 'zod'
import { BOAT_CLASSES, type BoatClass, type CrewMember as CrewMemberType } from './types'
import type { GnssPlacement as GnssPlacementType } from './devices'
import type { LatLng as LatLngType, Line as LineType, Split as SplitType, ProcessedResult as ProcessedResultType, EntryConditions as EntryConditionsType, CourseType as CourseTypeType } from '@paddlesnitch/timing/types'

export const modelRegistry = z.registry<{ id: string }>()
/** Registers a schema under its name. The other packages' model files (analysis,
 *  waterways) register theirs here too, so there is one model.json. */
export const named = <T extends z.ZodType>(id: string, schema: T): T => { modelRegistry.add(schema, { id }); return schema }
/** An instant, ISO 8601 with an offset. */
export const timestamp = () => z.iso.datetime({ offset: true })
/** A calendar day as the user gave it, YYYY-MM-DD. */
export const day = () => z.string().describe('A calendar day, YYYY-MM-DD')

// ---- Shared parts ----

export const LatLng = named('LatLng', z.tuple([z.number(), z.number()]).describe('[latitude, longitude] in degrees, never GeoJSON order'))
export const Line = named('Line', z.tuple([LatLng, LatLng]).describe('A start, finish or gate line: exactly two points'))
export const BoatClassSchema = named('BoatClass', z.enum(BOAT_CLASSES as [BoatClass, ...BoatClass[]]))
export const Seat = named('Seat', z.union([z.int(), z.literal('C')]).describe('Seat number from the bow, or "C" for the cox'))
export const CrewMember = named('CrewMember', z.object({ name: z.string(), seat: Seat }))
export const Split = named('Split', z.object({
  distance: z.number().describe('Metres from the start'),
  elapsedSeconds: z.number().describe('Seconds from the start crossing'),
}))
export const ProcessedResult = named('ProcessedResult', z.object({
  startTimestamp: timestamp(),
  finishTimestamp: timestamp(),
  totalElapsedSeconds: z.number(),
  splits: z.array(Split),
  trackSegment: z.array(LatLng).optional().describe('The path from the start crossing to the finish crossing'),
  runCount: z.int().optional().describe('Valid runs in the upload; this is the fastest. Absent means one'),
  avgStrokeRate: z.number().optional().describe('Strokes per minute over the race, when the trace had them'),
}))
export const EntryConditions = named('EntryConditions', z.object({
  capturedAt: timestamp(),
  at: timestamp().describe('The instant the conditions describe: the finish'),
  weather: z.object({
    temperatureC: z.number().optional(),
    precipitationMm: z.number().optional(),
    windSpeedKmh: z.number().optional(),
    windDirectionDeg: z.number().optional(),
  }).optional(),
  flow: z.object({
    stationId: z.string(),
    stationLabel: z.string().optional(),
    valueM3s: z.number().optional(),
    at: timestamp().optional(),
  }).optional(),
}))
export const Visibility = named('Visibility', z.enum(['public', 'private', 'group']))
export const Participation = named('Participation', z.enum(['members', 'invitational', 'public']))
export const JoinPolicy = named('JoinPolicy', z.enum(['invite_only', 'request', 'open']))
export const CourseType = named('CourseType', z.enum(['point_to_point', 'loop', 'gate', 'one_way', 'out_and_back', 'lap', 'figure_eight'])
  .describe('point_to_point, loop and gate; the rest are legacy names'))

// ---- Records ----

export const Course = named('Course', z.object({
  id: z.string(),
  name: z.string(),
  sport: z.enum(['kayak', 'rowing', 'both']),
  type: CourseType,
  startLine: Line,
  finishLine: Line.optional().describe('point_to_point only'),
  distanceMetres: z.number(),
  minValidSeconds: z.number().optional().describe('Shorter results are discarded'),
  gateDirection: z.union([z.literal(1), z.literal(-1)]).optional().describe('Legacy single gate'),
  gates: z.array(z.object({ line: Line, direction: z.union([z.literal(1), z.literal(-1)]) })).optional().describe('gate courses: the checkpoints in order'),
  groupId: z.string().optional().describe('The owning group; absent only on data from before groups'),
  adminUserId: z.string().describe('Who created it'),
  visibility: Visibility,
  visibleToGroupId: z.string().optional().describe('Present when visibility is group'),
  createdAt: timestamp(),
}))

export const Trial = named('Trial', z.object({
  id: z.string(),
  courseId: z.string(),
  name: z.string(),
  date: day(),
  status: z.enum(['open', 'closed']),
  groupId: z.string().optional(),
  adminUserId: z.string(),
  visibility: Visibility,
  visibleToGroupId: z.string().optional(),
  participation: Participation,
  invitedUserIds: z.array(z.string()),
  submitToken: z.string().optional().describe('The shareable submit link'),
  createdAt: timestamp(),
}))

export const Entry = named('Entry', z.object({
  entryId: z.string(),
  userId: z.string(),
  displayName: z.string(),
  submittedAt: timestamp(),
  filename: z.string(),
  raceDate: day(),
  boatClass: BoatClassSchema,
  crew: z.array(CrewMember),
  result: ProcessedResult,
  conditions: EntryConditions.optional(),
  note: z.string().optional().describe("The paddler's private note"),
}))

export const LeaderboardRow = named('LeaderboardRow', z.object({
  entryId: z.string(),
  userId: z.string(),
  displayName: z.string(),
  submittedAt: timestamp(),
  raceDate: day(),
  boatClass: BoatClassSchema,
  crew: z.array(CrewMember),
  totalElapsedSeconds: z.number(),
  splits: z.array(Split),
  runCount: z.int().optional(),
  avgStrokeRate: z.number().optional(),
  conditions: EntryConditions.optional(),
}))

export const Group = named('Group', z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  ownerId: z.string(),
  adminUserIds: z.array(z.string()),
  memberUserIds: z.array(z.string()),
  createdAt: timestamp(),
  joinPolicy: JoinPolicy.optional().describe('Absent means request'),
  joinLinkToken: z.string().optional().describe('The shareable join link'),
}))

export const JoinRequest = named('JoinRequest', z.object({
  id: z.string(),
  groupId: z.string(),
  userId: z.string(),
  requestedAt: timestamp(),
  status: z.enum(['pending', 'accepted', 'declined']),
}))

export const GroupInvitation = named('GroupInvitation', z.object({
  id: z.string(),
  groupId: z.string(),
  role: z.enum(['admin', 'member']),
  invitedBy: z.string(),
  toUserId: z.string().optional().describe('Set when the person has an account'),
  toEmail: z.string().optional().describe('Set when they have none yet'),
  createdAt: timestamp(),
  expiresAt: timestamp(),
  status: z.enum(['pending', 'accepted', 'declined', 'expired']),
}))

export const ProfileSettings = named('ProfileSettings', z.object({
  public: z.boolean().describe('Profiles are private until the paddler opts in'),
  handle: z.string().optional().describe('A claimed vanity handle'),
}))

export const TosConsent = named('TosConsent', z.object({
  acceptances: z.array(z.object({ version: z.string(), acceptedAt: timestamp() })),
}))

export const GnssPlacement = named('GnssPlacement', z.enum(['deck', 'pocket', 'dry_bag', 'body', 'not_set']).describe('Where the phone was while it recorded'))

export const Recording = named('Recording', z.object({
  sessionId: z.string(),
  deviceId: z.string().describe("The tracker's id (its chip's MAC, hex); not a secret"),
  userId: z.string(),
  filename: z.string().describe('As the tracker named it, e.g. track_0012.csv'),
  uploadedAt: timestamp(),
  startedAt: timestamp().optional(),
  endedAt: timestamp().optional(),
  distanceMetres: z.number().optional(),
  points: z.int().describe('Rows in the file'),
  motion: z.object({ uploadedAt: timestamp(), bytes: z.int(), rows: z.int() }).optional().describe('Set once the motion file (_imu.csv) has arrived'),
  gnss: z.object({ uploadedAt: timestamp(), bytes: z.int(), rows: z.int(), placement: GnssPlacement.optional() }).optional()
    .describe("Set once a phone's location detail (_gnss.csv) has arrived; kept for diagnostics, nothing on screen uses it"),
}))

export type LatLng = z.infer<typeof LatLng>
export type Line = z.infer<typeof Line>
export type Course = z.infer<typeof Course>
export type Trial = z.infer<typeof Trial>
export type Entry = z.infer<typeof Entry>
export type LeaderboardRow = z.infer<typeof LeaderboardRow>
export type Group = z.infer<typeof Group>
export type JoinRequest = z.infer<typeof JoinRequest>
export type GroupInvitation = z.infer<typeof GroupInvitation>
export type ProfileSettings = z.infer<typeof ProfileSettings>
export type TosConsent = z.infer<typeof TosConsent>
export type Recording = z.infer<typeof Recording>
export type Visibility = z.infer<typeof Visibility>
export type Participation = z.infer<typeof Participation>
export type JoinPolicy = z.infer<typeof JoinPolicy>

/** Where an entry is: the three ids that place it. */
export type EntryRef = { trialId: string; userId: string; entryId: string }

// ---- Entities: how the records relate ----

/** Who may see a field, when not everyone who sees the record may. */
type Audience = 'owner' | 'organisers' | 'admins'

export type Entity = {
  schema: z.ZodType
  /** The fields that identify one record. */
  key: string[]
  /** Key fields that come from where the record lives, not from the record itself. */
  scope?: Record<string, string>
  /** Fields that name another entity's record (or a user). */
  refs?: Record<string, string>
  /** Fields only some people see; everyone else gets the record without them. */
  restricted?: Record<string, Audience>
  /** Worked out from other records; never written directly. */
  derivedFrom?: string
  /** Fields records are commonly looked up by, besides the key. */
  lookups?: string[][]
  about: string
}

export const modelEntities = {
  Course: {
    schema: Course, key: ['id'],
    refs: { groupId: 'Group', visibleToGroupId: 'Group', adminUserId: 'User' },
    lookups: [['groupId']],
    about: 'A stretch of water with a start line and a finish line, gates or one line crossed twice.',
  },
  Trial: {
    schema: Trial, key: ['id'],
    refs: { courseId: 'Course', groupId: 'Group', visibleToGroupId: 'Group', adminUserId: 'User', invitedUserIds: 'User' },
    restricted: { submitToken: 'organisers', invitedUserIds: 'organisers' },
    lookups: [['courseId'], ['status']],
    about: 'A time trial on a course, open for entries until closed.',
  },
  Entry: {
    schema: Entry, key: ['trialId', 'userId', 'entryId'], scope: { trialId: 'Trial' },
    refs: { userId: 'User' },
    restricted: { note: 'owner' },
    lookups: [['userId']],
    about: "One paddler's timed run in a trial.",
  },
  LeaderboardRow: {
    schema: LeaderboardRow, key: ['trialId', 'entryId'], scope: { trialId: 'Trial' },
    refs: { userId: 'User' },
    derivedFrom: 'Entry',
    about: "A trial's results, fastest first: rebuilt from its entries on every upload.",
  },
  Group: {
    schema: Group, key: ['id'],
    refs: { ownerId: 'User', adminUserIds: 'User', memberUserIds: 'User' },
    restricted: { joinLinkToken: 'admins' },
    about: 'A club, squad or team. It owns courses and trials.',
  },
  JoinRequest: {
    schema: JoinRequest, key: ['id'], refs: { groupId: 'Group', userId: 'User' },
    lookups: [['groupId']],
    about: 'A request to join a group, for its admins to approve.',
  },
  GroupInvitation: {
    schema: GroupInvitation, key: ['id'], refs: { groupId: 'Group', invitedBy: 'User', toUserId: 'User' },
    restricted: { toEmail: 'admins' },
    lookups: [['groupId'], ['toUserId']],
    about: 'An invitation to join a group.',
  },
  ProfileSettings: {
    schema: ProfileSettings, key: ['userId'], scope: { userId: 'User' },
    about: "A paddler's profile choices: one per account.",
  },
  TosConsent: {
    schema: TosConsent, key: ['userId'], scope: { userId: 'User' },
    restricted: { acceptances: 'owner' },
    about: 'Which versions of the terms a paddler accepted, and when.',
  },
  Recording: {
    schema: Recording, key: ['deviceId', 'sessionId'],
    refs: { userId: 'User' },
    lookups: [['userId']],
    about: 'One file a tracker or phone uploaded: the raw recording a paddle is worked out from. Only its owner sees it.',
  },
} satisfies Record<string, Entity>

/** mobile/contract/model/: a JSON Schema per record and part, and model.json.
 *  `entities` adds the other packages' (the generator passes them all); their
 *  schemas are in the registry once their model file is imported. */
export function modelContractFiles(entities: Record<string, Entity> = modelEntities): Record<string, string> {
  const { schemas } = z.toJSONSchema(modelRegistry, {
    target: 'draft-07',
    uri: id => `${id}.schema.json`,
    // A newer server may add fields; an app must keep reading.
    override: ({ jsonSchema }) => { delete jsonSchema.additionalProperties },
  })
  const files: Record<string, string> = {}
  for (const [id, schema] of Object.entries(schemas)) files[`${id}.schema.json`] = json(schema)
  files['model.json'] = json(Object.fromEntries(Object.entries(entities).map(([name, e]: [string, Entity]) => {
    const { schema, ...rest } = e
    return [name, { schema: `${modelRegistry.get(schema)!.id}.schema.json`, ...rest }]
  })))
  return files
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n'

// ---- Type checks: the schemas match the types used elsewhere ----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Check<T extends true> = T
export type _ModelChecks = [
  Check<Same<LatLng, LatLngType>>,
  Check<Same<Line, LineType>>,
  Check<Same<z.infer<typeof Split>, SplitType>>,
  Check<Same<z.infer<typeof ProcessedResult>, ProcessedResultType>>,
  Check<Same<z.infer<typeof EntryConditions>, EntryConditionsType>>,
  Check<Same<z.infer<typeof CourseType>, CourseTypeType>>,
  Check<Same<z.infer<typeof CrewMember>, CrewMemberType>>,
  Check<Same<z.infer<typeof GnssPlacement>, GnssPlacementType>>,
]
