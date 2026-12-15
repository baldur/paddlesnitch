// @vitest-environment node
// Trials and courses are listed by their folders, not by listing everything
// under trials/ (every entry, trace, failed upload and leaderboard), which
// grew with every race anyone uploaded. And listPrefixes behaves the same
// locally as on S3: names of the folders directly under a prefix.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { makeDataDir, cleanDataDir } from './helpers'

const listed = vi.hoisted(() => ({ prefixes: [] as string[] }))
vi.mock('@paddlesnitch/core/storage', async (orig) => {
  const real = await orig<typeof import('@paddlesnitch/core/storage')>()
  return { ...real, listKeys: (p: string) => { listed.prefixes.push(p); return real.listKeys(p) } }
})

import { putJson, listPrefixes } from '@paddlesnitch/core/storage'
import { listTrials, listCourses, listCourseTrials, listOpenTrials, listTrialsCreatedBy, listCoursesCreatedBy } from '@/lib/catalogue'
import { listUserEntries, listUserFailedUploads } from '@paddlesnitch/core/entry-store'

let dataDir: string
beforeEach(async () => {
  dataDir = await makeDataDir(); listed.prefixes = []
  for (const t of ['t1', 't2']) {
    await putJson(`trials/${t}/metadata.json`, { id: t, courseId: 'c1' })
    await putJson(`trials/${t}/leaderboard.json`, [])
    for (const u of ['me', 'them']) await putJson(`trials/${t}/entries/${u}/e-${t}-${u}/result.json`, { entryId: `e-${t}-${u}` })
  }
  await putJson('trials/t1/failed-uploads/me/f1/diagnostic.json', { failed: 'f1' })
  // A trial folder without metadata (half-written): not a trial.
  await putJson('trials/t3/entries/me/e3/result.json', {})
  await putJson('courses/c1/metadata.json', { id: 'c1' })
})
afterEach(async () => { await cleanDataDir(dataDir) })

describe('listing trials and courses', () => {
  it('lists folder names under a prefix, and nothing for a missing one', async () => {
    expect(await listPrefixes('trials/')).toEqual(['t1', 't2', 't3'])
    expect(await listPrefixes('nothing/')).toEqual([])
  })

  it('reads each trial and course record, without listing any entries', async () => {
    expect((await listTrials()).map(t => t.id)).toEqual(['t1', 't2'])
    expect((await listCourses()).map(c => c.id)).toEqual(['c1'])
    expect(listed.prefixes).toEqual([])
  })

  it("finds one user's entries and failed uploads, in every trial, and nobody else's", async () => {
    expect((await listUserEntries('me')).map(e => e.ref).sort((a, b) => a.trialId.localeCompare(b.trialId))).toEqual([
      { trialId: 't1', userId: 'me', entryId: 'e-t1-me' }, { trialId: 't2', userId: 'me', entryId: 'e-t2-me' }, { trialId: 't3', userId: 'me', entryId: 'e3' },
    ])
    expect(await listUserFailedUploads('me')).toEqual([{ failed: 'f1' }])
    expect(listed.prefixes.every(p => /^trials\/[^/]+\/(entries|failed-uploads)\/me\/$/.test(p))).toBe(true)
  })

  it("answers a course's trials, the open ones, and the ones someone created", async () => {
    await putJson('trials/t1/metadata.json', { id: 't1', courseId: 'c1', status: 'open', adminUserId: 'me' })
    await putJson('trials/t2/metadata.json', { id: 't2', courseId: 'c2', status: 'closed', adminUserId: 'them' })
    await putJson('courses/c2/metadata.json', { id: 'c2', adminUserId: 'me' })
    const ids = (xs: { id: string }[]) => xs.map(x => x.id).sort()

    expect(ids(await listCourseTrials('c1'))).toEqual(['t1'])
    expect(ids(await listCourseTrials('c2'))).toEqual(['t2'])
    expect(ids(await listOpenTrials())).toEqual(['t1'])
    expect(ids(await listTrialsCreatedBy('them'))).toEqual(['t2'])
    expect(ids(await listCoursesCreatedBy('me'))).toEqual(['c2'])
    expect(listed.prefixes).toEqual([])
  })
})

