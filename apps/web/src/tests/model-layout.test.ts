// Routes and pages call model modules; only model modules know storage keys
// (docs/features/model-modules.md). This test fails when a file under src/app
// imports the storage module or spells out a storage key, so the S3 layout
// can't leak back into routes and pages.
//
// PENDING lists the files whose data hasn't moved behind a model module yet.
// It only shrinks: when a file's data moves behind a model, take it off the
// list (the test fails until you do).
import fs from 'fs'
import path from 'path'
import { describe, it, expect } from 'vitest'

const PENDING: string[] = [
  'api/account/export/route.ts',
  'api/account/route.ts',
  'api/devices/firmware/download/route.ts',
  'api/v1/trials/[trialId]/leaderboard/route.ts',
  'api/v1/trials/[trialId]/route.ts',
  'att/api/auth/google/callback/route.ts',
  'att/api/courses/[courseId]/route.ts',
  'att/api/courses/route.ts',
  'att/api/entries/[entryId]/route.ts',
  'att/api/trials/[trialId]/can-submit/route.ts',
  'att/api/trials/[trialId]/invitations/[userId]/route.ts',
  'att/api/trials/[trialId]/invitations/route.ts',
  'att/api/trials/[trialId]/leaderboard/route.ts',
  'att/api/trials/[trialId]/route.ts',
  'att/api/trials/[trialId]/upload/route.ts',
  'att/api/trials/route.ts',
  'att/courses/[courseId]/page.tsx',
  'att/page.tsx',
  'att/trials/[trialId]/page.tsx',
]

const STORAGE_IMPORT = /from\s+['"](@\/lib\/storage|@paddlesnitch\/core\/storage|(\.{1,2}\/)+(lib\/)?storage)['"]/
const STORAGE_KEY = /[`'"](courses|trials|users|groups|analysis|devices|device-tokens|device-keys|device-claims|device-claim-codes|firmware|exports|usernames|strava-athletes|pending-invitations|buddies|games|jobs|entry-ids|auth|derived|beta-signups|plans|portages|rate)\//

function touchesStorage(source: string): boolean {
  return STORAGE_IMPORT.test(source) || STORAGE_KEY.test(source)
}

const APP = path.join(__dirname, '../app')

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

describe('model layout', () => {
  it('flags storage imports and storage keys, not URLs or other imports', () => {
    expect(touchesStorage('getJson(`trials/${id}/metadata.json`)')).toBe(true)
    expect(touchesStorage("import { getJson } from '@/lib/storage'")).toBe(true)
    expect(touchesStorage("import { putJson } from '@paddlesnitch/core/storage'")).toBe(true)
    expect(touchesStorage("import { listKeys } from '../../lib/storage'")).toBe(true)
    expect(touchesStorage("router.push('/att/trials/abc')")).toBe(false)
    expect(touchesStorage("import { NextResponse } from 'next/server'")).toBe(false)
    expect(touchesStorage("import { getLeaderboard } from '@/lib/leaderboard'")).toBe(false)
  })

  it('keeps storage out of routes and pages, except files still PENDING', () => {
    const offenders = sourceFiles(APP)
      .filter(f => touchesStorage(fs.readFileSync(f, 'utf8')))
      .map(f => path.relative(APP, f).split(path.sep).join('/'))
      .sort()
    const unexpected = offenders.filter(f => !PENDING.includes(f))
    const stale = PENDING.filter(f => !offenders.includes(f))
    expect(unexpected, 'these files touch storage directly: move the data behind a model module').toEqual([])
    expect(stale, 'these files no longer touch storage: take them off PENDING').toEqual([])
  })
})
