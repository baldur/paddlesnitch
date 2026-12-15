// The river planner's part of the data model (docs/features/data-model.md): a
// saved plan and a portage contribution. Registered in the same registry as @paddlesnitch/core/model, so
// there is one model.json; the mobile-contract generator imports this file and
// adds waterwaysModelEntities. plan.ts, plan-store.ts and portage.ts alias these types
// (type-only imports, so the planner's client bundle never loads zod). Pure.
import { z } from 'zod'
import { named, timestamp, LatLng, type Entity } from '@paddlesnitch/core/model'

export const PlanShape = named('PlanShape', z.enum(['one_way', 'return']).describe('There, or there and back'))

export const PlanInput = named('PlanInput', z.object({
  start: LatLng,
  finish: LatLng,
  shape: PlanShape,
  startAt: timestamp().optional().describe('With it, every stop gets a clock time'),
  paceKmh: z.number().describe('Moving pace'),
  portageMinutes: z.number().describe('Added at every portage'),
}).describe("A plan's inputs: the stops are worked out from the current river data each time it opens"))

export const SavedPlan = named('SavedPlan', PlanInput.extend({
  id: z.string(),
  title: z.string(),
  region: z.string(),
  createdAt: timestamp(),
  updatedAt: timestamp(),
  shareId: z.string().optional().describe('The share link; absent means private'),
  notes: z.string().optional().describe("The paddler's notes on the whole plan"),
  stopNotes: z.record(z.string(), z.string()).optional().describe('Notes on stops, by feature id'),
}))

const Bank = z.enum(['left', 'right'])

export const PortageSeen = named('PortageSeen', z.object({
  banks: z.tuple([Bank, Bank]).describe('The bank of each landing, looking the way it was paddled from landings[0] to landings[1]'),
  headingDeg: z.number(),
}).describe('Banks as a person saw them on the water, which beat working them out from GPS'))

export const PortageObserved = named('PortageObserved', z.object({
  at: timestamp().describe('The take-out'),
  gauge: z.object({
    source: z.literal('ea'),
    id: z.string(),
    name: z.string(),
    river: z.string().optional(),
    valueM: z.number().describe("Stage on the gauge's own scale"),
    flowM3s: z.number().optional(),
    state: z.enum(['low', 'normal', 'high']).optional(),
    readAt: timestamp(),
  }).optional().describe('The nearest gauge then: a landing that works at one level may not at another'),
}).describe('When a carry was seen first-hand'))

export const PortageStatus = named('PortageStatus', z.enum(['pending', 'held', 'not_published'])
  .describe("A contribution with a note waits while its check runs (pending), is held for review (held), or was removed (not_published). Absent once public"))

export const PortageVerdict = named('PortageVerdict', z.object({
  category: z.enum(['racist', 'sexist', 'offensive', 'rude', 'flagged', 'unchecked']).describe("flagged: hidden by paddlers' flags; unchecked: the check couldn't run"),
}).describe('Why a note is held'))

export const Portage = named('Portage', z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string().describe("The contributor's display name when saved"),
  featureId: z.string().optional().describe('The lock or weir it is at'),
  at: LatLng.describe("That feature's position, to find it again if its id changes"),
  landings: z.tuple([LatLng, LatLng]).describe('Where you get out and back in, either order: which is the take-out depends on the way you paddle'),
  notes: z.string().optional(),
  rollers: z.boolean().optional(),
  licence: z.enum(['CC0-1.0', 'ODbL-1.0']).describe('ODbL: a path mapped in OpenStreetMap'),
  createdAt: timestamp(),
  updatedAt: timestamp(),
  hidden: z.boolean().optional().describe('Hidden by an admin, or by enough flags'),
  observed: PortageObserved.optional(),
  seen: PortageSeen.optional(),
  status: PortageStatus.optional(),
  verdict: PortageVerdict.optional(),
  reviewRef: z.string().optional().describe('The random name of its review issue'),
}))

export type PortageSeen = z.infer<typeof PortageSeen>
export type PortageObserved = z.infer<typeof PortageObserved>
export type PortageStatus = z.infer<typeof PortageStatus>
export type PortageVerdict = z.infer<typeof PortageVerdict>
export type PortageContribution = z.infer<typeof Portage>

export type PlanShape = z.infer<typeof PlanShape>
export type PlanInput = z.infer<typeof PlanInput>
export type SavedPlan = z.infer<typeof SavedPlan>

export const waterwaysModelEntities = {
  SavedPlan: {
    schema: SavedPlan, key: ['userId', 'id'], scope: { userId: 'User' },
    about: "A river trip a paddler saved. Private until shared: then anyone with the link sees all of it, notes included (the crew wants them), and the owner's buddies see it listed. It keeps the inputs, never the computed stops.",
  },
  Portage: {
    schema: Portage, key: ['id'], refs: { userId: 'User' },
    restricted: { userId: 'owner', status: 'owner', verdict: 'owner', reviewRef: 'admins' },
    lookups: [['featureId']],
    about: "A paddler's details of a portage (the two landings, notes, rollers), released under CC0 and shown on everyone's routes. One with a note is checked first and stays the author's own until it passes. Everyone else sees it without who wrote it or its moderation state. Hidden ones are kept but not shown on routes.",
  },
} satisfies Record<string, Entity>
