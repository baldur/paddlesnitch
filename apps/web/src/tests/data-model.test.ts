// @vitest-environment node
// The data model (docs/features/data-model.md): records the app really writes,
// through its own routes, fit the schemas the phone apps generate their local
// storage from. A field the server writes in another shape (a timestamp
// without an offset, a number as a string) would break an app's decoder.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { makeDataDir, cleanDataDir, makeUser, makeGpxBuffer, makeTestTrack } from './helpers'
import { Course, Trial, Entry, LeaderboardRow, Group, modelEntities, modelRegistry } from '@paddlesnitch/core/model'
import type { z } from 'zod'
vi.mock('next/headers', () => ({ cookies: vi.fn() }))
import { cookies } from 'next/headers'
import { POST as createGroup } from '@/app/att/api/groups/route'
import { POST as createCourse } from '@/app/att/api/courses/route'
import { POST as createTrial } from '@/app/att/api/trials/route'
import { POST as upload } from '@/app/att/api/trials/[trialId]/upload/route'
import { getGroup } from '@/lib/groups'
import { getCourse, getTrial } from '@/lib/catalogue'
import { listTrialEntries } from '@/lib/entries'
import { getLeaderboard } from '@/lib/leaderboard'

let dataDir: string
beforeEach(async () => { dataDir = await makeDataDir() })
afterEach(async () => { await cleanDataDir(dataDir) })

function signIn(idToken: string) {
  vi.mocked(cookies).mockResolvedValue({
    get: (name: string) => name === 'tt_id' ? { name, value: idToken } : undefined,
  } as ReturnType<typeof cookies> extends Promise<infer T> ? T : never)
}
const post = (url: string, body: unknown) => new NextRequest(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

function fits(schema: z.ZodType, record: unknown) {
  const r = schema.safeParse(record)
  expect(r.success, r.success ? '' : JSON.stringify(r.error.issues, null, 2)).toBe(true)
}

describe('the data model', () => {
  it('fits the group, course, trial, entry and leaderboard the app writes', async () => {
    const user = await makeUser('Model Paddler')
    signIn(user.idToken)
    const group = await (await createGroup(post('http://x/att/api/groups', { name: 'River Club' }))).json()
    const course = await (await createCourse(post('http://x/att/api/courses', {
      name: 'Reach', sport: 'kayak', type: 'point_to_point', groupId: group.id,
      startLine: [[51.525, -0.91], [51.525, -0.89]], finishLine: [[51.575, -0.91], [51.575, -0.89]],
    }))).json()
    const trial = await (await createTrial(post('http://x/att/api/trials', { courseId: course.id, name: 'Spring', date: '2026-04-01' }))).json()
    const form = new FormData()
    form.append('file', new File([makeGpxBuffer(makeTestTrack())], 'run.gpx'))
    form.append('boatClass', 'K1')
    form.append('crew', JSON.stringify([{ name: 'Model Paddler', seat: 1 }]))
    const res = await upload(new NextRequest(`http://x/att/api/trials/${trial.id}/upload`, { method: 'POST', body: form }), { params: Promise.resolve({ trialId: trial.id }) })
    expect(res.status).toBe(201)

    fits(Group, await getGroup(group.id))
    fits(Course, await getCourse(course.id))
    fits(Trial, await getTrial(trial.id))
    const entries = await listTrialEntries(trial.id)
    expect(entries).toHaveLength(1)
    fits(Entry, entries[0])
    const board = await getLeaderboard(trial.id)
    expect(board).toHaveLength(1)
    fits(LeaderboardRow, board[0])
  })

  it('names only real fields and entities in model.json', () => {
    const entities = new Set([...Object.keys(modelEntities), 'User'])
    for (const [name, e] of Object.entries(modelEntities)) {
      expect(modelRegistry.get(e.schema), name).toBeDefined()
      const fields = new Set(Object.keys((e.schema as z.ZodObject).shape))
      const scope = 'scope' in e ? Object.keys(e.scope) : []
      for (const k of e.key) expect(fields.has(k) || scope.includes(k), `${name}.key ${k}`).toBe(true)
      for (const [f, target] of Object.entries('refs' in e ? e.refs : {})) {
        expect(fields.has(f), `${name}.refs ${f}`).toBe(true)
        expect(entities.has(target), `${name}.refs ${f} → ${target}`).toBe(true)
      }
      for (const f of Object.keys('restricted' in e ? e.restricted : {})) expect(fields.has(f), `${name}.restricted ${f}`).toBe(true)
      for (const l of 'lookups' in e ? e.lookups : []) for (const f of l) expect(fields.has(f), `${name}.lookups ${f}`).toBe(true)
      if ('derivedFrom' in e) expect(entities.has(e.derivedFrom), `${name}.derivedFrom`).toBe(true)
    }
  })
})
