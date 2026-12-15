// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeDataDir, cleanDataDir } from '../tests/helpers'
import { getJson, getObject, listKeys } from './storage'
import { saveEntry, getEntry, saveFailedUpload, resolveEntry, type StoredEntry } from './entries'

const entry: StoredEntry = {
  entryId: 'e1', userId: 'u1', displayName: 'Paddler',
  submittedAt: '2026-01-01T00:00:00Z', filename: 'run.gpx', raceDate: '2026-01-01',
  boatClass: 'K1', crew: [{ seat: 1, name: 'Paddler' }],
  result: { startTimestamp: '2026-01-01T10:00:00Z', finishTimestamp: '2026-01-01T10:01:00Z', totalElapsedSeconds: 60, splits: [] },
}

describe('entries', () => {
  let dataDir: string
  beforeEach(async () => { dataDir = await makeDataDir() })
  afterEach(async () => { await cleanDataDir(dataDir) })

  it('returns null for an unknown entry', async () => {
    expect(await getEntry('t1', 'u1', 'nope')).toBeNull()
  })

  it('stores the trace, the result and the permalink index at the usual keys', async () => {
    await saveEntry('t1', entry, 'lat,lon,timestamp\n')
    expect(await getEntry('t1', 'u1', 'e1')).toEqual(entry)
    expect(await getJson('trials/t1/entries/u1/e1/result.json')).toEqual(entry)
    expect((await getObject('trials/t1/entries/u1/e1/trace.csv'))?.toString()).toBe('lat,lon,timestamp\n')
    expect((await resolveEntry('e1'))?.trialId).toBe('t1')
  })

  it('keeps a failed upload under the paddler, one folder per failure', async () => {
    await saveFailedUpload('t1', 'u1', { filename: 'a.gpx' })
    await saveFailedUpload('t1', 'u1', { filename: 'b.gpx' })
    // Pins the layout: one folder per failure, as erasure and old exports expect.
    const keys = await listKeys('trials/t1/failed-uploads/u1/')
    expect(keys).toHaveLength(2)
    expect(keys.every(k => k.endsWith('/diagnostic.json'))).toBe(true)
  })
})
