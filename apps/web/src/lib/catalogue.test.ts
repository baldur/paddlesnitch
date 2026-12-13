// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeDataDir, cleanDataDir } from '../tests/helpers'
import { getJson } from './storage'
import { getCourse, saveCourse, listCourses, getTrial, saveTrial, listTrials } from './catalogue'
import type { CourseMetadata, TrialMetadata } from './types'

const course: CourseMetadata = {
  id: 'c1', name: 'Weir sprint', sport: 'kayak', type: 'point_to_point',
  startLine: [[51.45, -0.97], [51.4501, -0.9701]],
  finishLine: [[51.46, -0.96], [51.4601, -0.9601]],
  distanceMetres: 1000, groupId: 'g1', adminUserId: 'u1',
  visibility: 'public', createdAt: '2026-01-01T00:00:00Z',
}

describe('courses', () => {
  let dataDir: string
  beforeEach(async () => { dataDir = await makeDataDir() })
  afterEach(async () => { await cleanDataDir(dataDir) })

  it('returns null for an unknown course', async () => {
    expect(await getCourse('nope')).toBeNull()
  })

  it('saves a course where it has always been stored and reads it back', async () => {
    await saveCourse(course)
    expect(await getCourse('c1')).toEqual(course)
    expect(await getJson('courses/c1/metadata.json')).toEqual(course)
    expect(await listCourses()).toEqual([course])
  })

  it('replaces a course on a second save', async () => {
    await saveCourse(course)
    await saveCourse({ ...course, name: 'Renamed' })
    expect((await getCourse('c1'))?.name).toBe('Renamed')
  })
})

const trial = {
  id: 't1', courseId: 'c1', name: 'Spring sprint', date: '2026-04-01',
  status: 'open', groupId: 'g1', adminUserId: 'u1',
  visibility: 'public', participation: 'members', createdAt: '2026-01-01T00:00:00Z',
} as TrialMetadata

describe('trials', () => {
  let dataDir: string
  beforeEach(async () => { dataDir = await makeDataDir() })
  afterEach(async () => { await cleanDataDir(dataDir) })

  it('returns null for an unknown trial', async () => {
    expect(await getTrial('nope')).toBeNull()
  })

  it('saves a trial where it has always been stored and reads it back', async () => {
    await saveTrial(trial)
    expect(await getTrial('t1')).toEqual(trial)
    expect(await getJson('trials/t1/metadata.json')).toEqual(trial)
    expect(await listTrials()).toEqual([trial])
  })

  it('replaces a trial on a second save', async () => {
    await saveTrial(trial)
    await saveTrial({ ...trial, status: 'closed' })
    expect((await getTrial('t1'))?.status).toBe('closed')
  })
})
