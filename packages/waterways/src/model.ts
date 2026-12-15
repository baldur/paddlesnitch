// The river planner's part of the data model (docs/features/data-model.md): a
// saved plan. Registered in the same registry as @paddlesnitch/core/model, so
// there is one model.json; the mobile-contract generator imports this file and
// adds waterwaysModelEntities. plan.ts and plan-store.ts alias these types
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

export type PlanShape = z.infer<typeof PlanShape>
export type PlanInput = z.infer<typeof PlanInput>
export type SavedPlan = z.infer<typeof SavedPlan>

export const waterwaysModelEntities = {
  SavedPlan: {
    schema: SavedPlan, key: ['userId', 'id'], scope: { userId: 'User' },
    about: "A river trip a paddler saved. Private until shared: then anyone with the link sees all of it, notes included (the crew wants them), and the owner's buddies see it listed. It keeps the inputs, never the computed stops.",
  },
} satisfies Record<string, Entity>
