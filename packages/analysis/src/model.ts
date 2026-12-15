// The paddle side of the data model (docs/features/data-model.md): a saved
// paddle with its analysis, and a saved section. Registered in the same
// registry as @paddlesnitch/core/model, so there is one model.json; the
// mobile-contract generator imports this file and adds analysisModelEntities.
//
// The engine's and the store's types are aliases of these (analysis.ts,
// analysis-store.ts, saved-sections.ts import them as types only, so the
// engine's client bundle never loads zod). Pure, no storage.
import { z } from 'zod'
import { named, timestamp, LatLng, Line, BoatClassSchema, Seat, type Entity } from '@paddlesnitch/core/model'
import type { NoPaddleReason as NoPaddleReasonType } from '@paddlesnitch/timing/device'

// ---- Parts ----

export const AnalysisPoint = named('AnalysisPoint', z.object({
  t: z.number().describe('Seconds from the start of the paddle'),
  lat: z.number(),
  lng: z.number(),
  speed: z.number().describe('Metres per second'),
  sr: z.number().nullable().describe('Stroke rate, strokes per minute; null where the trace has none'),
  dps: z.number().nullable().describe('Distance per stroke, metres'),
}).describe('One map point; a paddle keeps at most about 900'))

export const Segment = named('Segment', z.object({
  kind: z.enum(['rest', 'cruise', 'surge']),
  fromT: z.number().describe('Seconds from the start'),
  toT: z.number(),
  durS: z.number(),
  distM: z.number(),
  avgSpeed: z.number().describe('Metres per second'),
  splitPer500: z.number().describe('Seconds per 500 m'),
  avgSR: z.number().nullable(),
  srCv: z.number().nullable().describe('Stroke-rate variation, %'),
  avgDps: z.number().nullable(),
  trend: z.string().optional(),
}))

export const SessionSet = named('SessionSet', z.object({
  count: z.int().describe('Surges in the set'),
  avgDurS: z.number(),
  avgSpeed: z.number(),
  avgSR: z.number().nullable(),
}))

export const PaddleConditions = named('PaddleConditions', z.object({
  windKmh: z.number().optional(),
  windDir: z.number().optional().describe('Degrees the wind comes from'),
  flowM3s: z.number().optional(),
  flowStation: z.string().optional(),
}))

export const NoPaddleReason = named('NoPaddleReason', z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('no_gps'), recordedS: z.number() }),
  z.object({ kind: z.literal('gps_lost'), lostAfterS: z.number(), recordedS: z.number() }),
  z.object({ kind: z.literal('too_short'), movedM: z.number(), minM: z.number() }),
]).describe('Why a recording has no map'))

export const AnalysisResult = named('AnalysisResult', z.object({
  durationS: z.number(),
  distanceKm: z.number(),
  avgSpeed: z.number().describe('Metres per second'),
  avgSR: z.number().nullable(),
  avgDps: z.number().nullable(),
  srCv: z.number().nullable().optional().describe('Stroke-rate variation over the paddle, %; lower is steadier'),
  cruiseSpeed: z.number().describe('Metres per second'),
  strokeRateDoubled: z.boolean().describe('Stroke rate was doubled (one blade side counted)'),
  points: z.array(AnalysisPoint),
  stops: z.array(Segment),
  surges: z.array(Segment),
  sets: z.array(SessionSet),
  insight: z.string(),
  insightModel: z.string().optional().describe('Which model wrote the insight; empty for the template'),
  conditions: PaddleConditions.optional(),
  noGps: z.object({ reason: NoPaddleReason, strokes: z.int() }).optional()
    .describe('The GPS failed: duration and stroke rate come from the motion data; distance and speeds are 0 and mean nothing'),
}))

export const PaddleSource = named('PaddleSource', z.object({
  type: z.enum(['file', 'strava', 'trial', 'device']).describe('strava only on paddles from before Strava was removed'),
  filename: z.string().optional(),
  stravaActivityId: z.number().optional(),
  sport: z.string().optional(),
  trialId: z.string().optional().describe('From one of your time-trial entries'),
  entryId: z.string().optional(),
  courseName: z.string().optional(),
  deviceId: z.string().optional().describe('From one of your trackers or phones'),
  deviceSessionId: z.string().optional(),
  deviceName: z.string().optional(),
  phone: z.literal(true).optional().describe('Recorded by a phone. Added by the server on the way out, never stored'),
}))

// ---- Records ----

export const Paddle = named('Paddle', z.object({
  id: z.string(),
  userId: z.string(),
  createdAt: timestamp().describe('When the analysis ran'),
  paddledAt: timestamp().describe('When the paddle started'),
  source: PaddleSource,
  doubleStrokeRate: z.boolean(),
  note: z.string().describe("The paddler's diary note"),
  insight: z.string(),
  result: AnalysisResult,
  boatClass: BoatClassSchema.optional(),
  seat: Seat.optional(),
  shareId: z.string().optional().describe('The public, unlisted share link; absent means private'),
  insightPending: z.literal(true).optional().describe('Saved with the plain summary; the AI one is still being written'),
  hiddenFromBuddies: z.literal(true).optional(),
}))

export const Gate = named('Gate', z.object({ line: Line, direction: z.union([z.literal(1), z.literal(-1)]).describe('Which side it must be crossed from') }))

export const SavedSection = named('SavedSection', z.object({
  id: z.string(),
  name: z.string(),
  gates: z.tuple([Gate, Gate]).describe('Start, then finish'),
  distanceMetres: z.number(),
  path: z.array(LatLng).describe('The line it was picked on, start to finish'),
  createdAt: timestamp(),
}))

export type AnalysisPoint = z.infer<typeof AnalysisPoint>
export type Segment = z.infer<typeof Segment>
export type SessionSet = z.infer<typeof SessionSet>
export type PaddleConditions = z.infer<typeof PaddleConditions>
export type AnalysisResult = z.infer<typeof AnalysisResult>
export type PaddleSource = z.infer<typeof PaddleSource>
export type Paddle = z.infer<typeof Paddle>
export type SavedSection = z.infer<typeof SavedSection>

// ---- Entities ----

export const analysisModelEntities = {
  Paddle: {
    schema: Paddle, key: ['userId', 'id'],
    refs: { userId: 'User' },
    restricted: {
      userId: 'owner', createdAt: 'owner', doubleStrokeRate: 'owner', note: 'owner', insight: 'owner',
      shareId: 'owner', insightPending: 'owner', hiddenFromBuddies: 'owner',
    },
    lookups: [['paddledAt']],
    about: "One paddle and its analysis, private to its owner. A buddy or a share link gets it without the restricted fields, with source cut to type and phone, and with result.insight replaced by the plain summary: the AI one is written from private notes.",
  },
  SavedSection: {
    schema: SavedSection, key: ['userId', 'id'], scope: { userId: 'User' },
    about: 'A stretch a paddler saved to race their paddles through: two gate lines. Private.',
  },
} satisfies Record<string, Entity>

// ---- Type checks ----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Check<T extends true> = T
export type _AnalysisModelChecks = [
  Check<Same<z.infer<typeof NoPaddleReason>, NoPaddleReasonType>>,
]
