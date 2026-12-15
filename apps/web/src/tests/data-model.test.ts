// @vitest-environment node
// The data model (docs/features/data-model.md): records the app really writes,
// through its own routes, fit the schemas the phone apps generate their local
// storage from. A field the server writes in another shape (a timestamp
// without an offset, a number as a string) would break an app's decoder.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { makeDataDir, cleanDataDir, makeUser, makeGpxBuffer, makeTestTrack } from './helpers'
import { Course, Trial, Entry, LeaderboardRow, Group, Recording, modelRegistry } from '@paddlesnitch/core/model'
import { Paddle, SavedSection } from '@paddlesnitch/analysis/model'
import { SavedPlan, Portage } from '@paddlesnitch/waterways/model'
import { allModelEntities as modelEntities } from '@/lib/mobile-contract'
import type { z } from 'zod'
vi.mock('next/headers', () => ({ cookies: vi.fn() }))
// The paddle pipeline's outside calls: weather, river flow, the AI.
vi.mock('@paddlesnitch/timing/weather', () => ({ getWeatherAt: () => Promise.resolve(null) }))
vi.mock('@paddlesnitch/timing/river-flow', () => ({ getFlowAt: () => Promise.resolve(null) }))
vi.mock('@paddlesnitch/analysis/llm', () => ({ generateInsight: async () => 'A written summary.' }))
vi.mock('@paddlesnitch/analysis/athlete-profile', () => ({ refreshAthleteProfile: async () => {} }))
import { cookies } from 'next/headers'
import { POST as createGroup } from '@/app/att/api/groups/route'
import { POST as createCourse } from '@/app/att/api/courses/route'
import { POST as createTrial } from '@/app/att/api/trials/route'
import { POST as upload } from '@/app/att/api/trials/[trialId]/upload/route'
import { getGroup } from '@/lib/groups'
import { getCourse, getTrial } from '@/lib/catalogue'
import { listTrialEntries } from '@/lib/entries'
import { getLeaderboard } from '@/lib/leaderboard'
import { analyseAndSave, writePendingSummary } from '@paddlesnitch/analysis/pipeline'
import { getSession, shareSession, updateSessionNote, updateSessionBoat } from '@paddlesnitch/analysis/analysis-store'
import { saveSection } from '@paddlesnitch/analysis/saved-sections'
import { savePlan, setPlanNotes, sharePlan } from '@paddlesnitch/waterways/plan-store'
import { addPortage, addPendingPortage, holdPortage, listMyPortages, listPublicPortages } from '@paddlesnitch/waterways/portage-store'
import { surveyPortages } from '@paddlesnitch/waterways/portage-survey'
import { storeDeviceSession } from '@paddlesnitch/core/devices'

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

  it('fits the paddle, recording, saved section and saved plan the app writes', async () => {
    const userId = 'model-paddler'
    // Ten minutes heading north at about 3 m/s, rating 60.
    const track = Array.from({ length: 600 }, (_, i) => ({ lat: 51.5 + i * 0.000027, lng: -0.9, timestamp: new Date(Date.UTC(2026, 9, 8, 9, 0, i)), strokeRate: 60 }))
    const { session } = await analyseAndSave(userId, track, { type: 'device', deviceId: 'ABCD1234', deviceSessionId: 's1', deviceName: 'Snitch' })
    fits(Paddle, await getSession(userId, session.id))   // as saved: summary pending
    await writePendingSummary(userId, session.id)
    await updateSessionNote(userId, session.id, 'Windy at the bridge.')
    await updateSessionBoat(userId, session.id, 'K2', 1)
    await shareSession(userId, session.id)
    fits(Paddle, await getSession(userId, session.id))

    fits(Recording, await storeDeviceSession(
      { deviceId: 'ABCD1234', userId, filename: 'track_0001.csv', startedAt: '2026-10-08T09:00:00Z', endedAt: '2026-10-08T09:10:00Z', distanceMetres: 1800, points: 600 },
      'lat,lon,timestamp\n',
    ))

    const section = await saveSection(userId, 'Bridge to lock', {
      startLine: [[51.501, -0.901], [51.501, -0.899]], finishLine: [[51.51, -0.901], [51.51, -0.899]],
      startSign: 1, finishSign: -1, sectionM: 1001.4, path: [[51.501, -0.9], [51.51, -0.9]],
    })
    fits(SavedSection, section)

    const plan = await savePlan(userId, {
      start: [51.45, -0.97], finish: [51.4, -1.0], shape: 'return', startAt: '2026-10-10T08:00:00.000Z',
      paceKmh: 8, portageMinutes: 3, title: 'Reading and back', region: 'gbie',
    })
    if (!plan || plan === 'too_many') throw new Error('plan not saved')
    await setPlanNotes(userId, plan.id, { notes: 'Bring lunch.', stop: { featureId: 'lock-1', text: 'Long carry.' } })
    fits(SavedPlan, await sharePlan(userId, plan.id))

    // A portage: live at once without a note; with one, held for review (verdict
    // on the author's copy, reviewRef only on the server's). Others see neither.
    const fields = { featureId: 'lock-1', at: [51.46, -0.95] as [number, number], landings: [[51.4601, -0.9501], [51.4599, -0.9499]] as [[number, number], [number, number]], rollers: true }
    const live = await addPortage({ id: userId, name: 'Model Paddler' }, fields)
    fits(Portage, live)
    const pending = await addPendingPortage({ id: userId, name: 'Model Paddler' }, { ...fields, notes: 'Steep steps.' })
    const held = await holdPortage(pending.id, { category: 'unchecked' })
    fits(Portage, held)
    expect(held?.reviewRef).toBeTruthy()
    const mine = await listMyPortages(userId)
    for (const p of mine) fits(Portage, p)
    expect(mine.find(p => p.id === pending.id)).toMatchObject({ status: 'held', verdict: { category: 'unchecked' } })
    expect(mine.find(p => p.id === pending.id)?.reviewRef).toBeUndefined()
    const othersSee = Portage.omit({ userId: true })
    for (const p of await listPublicPortages()) fits(othersSee, p)
    // The checked-in first-hand surveys, with when and at what level they were seen.
    expect(surveyPortages.length).toBeGreaterThan(0)
    for (const p of surveyPortages) fits(othersSee, p)
  })
})
