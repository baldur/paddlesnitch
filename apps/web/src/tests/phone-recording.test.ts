// @vitest-environment node
// A phone that records (C3, mobile/contract/README.md § Phone recording): the
// app adds its phone to the account, then uploads each recording as its owner
// through the tracker's own upload handling. The recording becomes a paddle
// with stroke rate, and export and erasure cover it like a tracker's.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { makeDataDir, cleanDataDir, makeUser } from './helpers'
import { sidecar, trackCsv } from './tracker-fixtures'

vi.mock('next/headers', () => ({ cookies: vi.fn() }))
vi.mock('@paddlesnitch/timing/weather', () => ({ getWeatherAt: async () => null }))
vi.mock('@paddlesnitch/analysis/llm', () => ({ generateInsight: async () => null }))
vi.mock('@paddlesnitch/timing/river-flow', () => ({ getFlowAt: () => Promise.resolve(null) }))

import { cookies } from 'next/headers'
import { POST as addPhoneRoute } from '@/app/api/account/devices/phone/route'
import { POST as upload } from '@/app/api/account/devices/[deviceId]/sessions/route'
import { DELETE as removeDevice } from '@/app/api/account/devices/route'
import { POST as claim } from '@/app/api/devices/claim/route'
import { POST as tokenRoute } from '@/app/api/devices/token/route'
import { POST as linkBluetooth } from '@/app/api/account/devices/link-bluetooth/route'
import { GET as stagedParts } from '@/app/api/account/devices/[deviceId]/sessions/route'
import { createHash } from 'crypto'
import { Uploaded } from '@paddlesnitch/api/contract'
import { markAccountErased, markAccountErasing, isAccountErased, erasureState } from '@paddlesnitch/core/erased'
import { publishFirmware, promoteFirmware } from '@/lib/firmware'
import { deflateSync } from 'zlib'
import { TEST_DEVICE_PUBKEY, linkProof } from './device-proof'
import { summariseGnssCsv, storeDeviceGnss, type DeviceAuth, isPhoneId, isTrackerId, isDeviceId, phoneDeviceId, listUserDevices, listUserDeviceSessions, MAX_PHONES, addPhone, exportUserDevices, eraseUserDevices, redeemToken, enrolDeviceKey, linkByTokenHash, revokeDevice, getUserDevice, stagedUploadParts } from '@/lib/devices'
import { isPhoneDeviceId, trackerSummaries } from '@/lib/device-view'
import { deviceList } from '@/lib/device-list'
import { listKeys, putJson } from '@/lib/storage'
import { runJob, listJobs } from '@/lib/jobs'
import { handleSessionUpload } from '@/lib/session-upload'
import { trackerPaddleId } from '@paddlesnitch/analysis/tracker-paddle'
import { getSession } from '@paddlesnitch/analysis/analysis-store'

let dataDir: string
beforeEach(async () => {
  dataDir = await makeDataDir()
  // Apps send no cookie: only the Bearer token signs them in.
  vi.mocked(cookies).mockResolvedValue({ get: () => undefined, set: () => {}, delete: () => {} } as unknown as Awaited<ReturnType<typeof cookies>>)
})
afterEach(async () => { await cleanDataDir(dataDir) })

const INSTALL = 'install-0123456789abcdef'
const NAME = 'track_20261101_070000.csv'
const TRACK = trackCsv(300, 9, { startMs: 400_000 })
const MOTION = sidecar({ seconds: 300, hz: 10, strokesPerMin: 56, startMs: 400_000 })

const req = (url: string, token: string | null, init: { method?: string; body?: BodyInit; type?: string } = {}) =>
  new NextRequest(`http://x${url}`, {
    method: init.method ?? 'POST',
    body: init.body,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': init.type ?? 'application/json',
      'x-paddlesnitch-app': 'android/0.1.0',
    },
  })
const params = (deviceId: string) => ({ params: Promise.resolve({ deviceId }) })
const add = (token: string | null, body: object = { installId: INSTALL, model: 'phone-android' }) =>
  addPhoneRoute(req('/api/account/devices/phone', token, { body: JSON.stringify(body) }))
const send = (token: string, deviceId: string, filename: string, body: string) =>
  upload(req(`/api/account/devices/${deviceId}/sessions?filename=${filename}`, token, { body, type: 'text/csv' }), params(deviceId))
const runJobs = async () => { for (const k of await listJobs('tracker-paddle')) expect(await runJob(k)).toBe('done') }

const GNSS = '# placement=dry_bag\n# full_tracking=1\nkind,utc_ms\ngps,1\nfused,1\nsky,\ngps,2\n'
const GNSS_NAME = NAME.replace('.csv', '_gnss.csv')

describe("a phone's location-detail file", () => {
  it('is stored beside its track with its row count and placement, and makes no paddle of its own', async () => {
    const u = await makeUser('Gnss Paddler')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const res = await send(u.idToken, deviceId, GNSS_NAME, GNSS)
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ gnssRows: 2, bytes: GNSS.length })
    const all = await listUserDeviceSessions(u.id)
    expect(all).toHaveLength(1)
    expect(all[0].gnss).toMatchObject({ rows: 2, bytes: GNSS.length, placement: 'dry_bag' })
    // By key: nothing reads the GNSS file back yet, so this pins where it lands.
    expect(await listKeys(`devices/${deviceId}/sessions/${all[0].sessionId}/`)).toContain(`devices/${deviceId}/sessions/${all[0].sessionId}/gnss.csv`)
    expect((await exportUserDevices(u.id)).recordings[0].gnss?.placement).toBe('dry_bag')
  })

  it('leaves out a placement it does not know', () => {
    expect(summariseGnssCsv('# placement=<b>\ngps,1\n')).toEqual({ rows: 1 })
  })

  it('a repeat replaces the file rather than refusing it', async () => {
    const u = await makeUser('Gnss Retrier')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    await send(u.idToken, deviceId, GNSS_NAME, GNSS)
    expect((await send(u.idToken, deviceId, GNSS_NAME, GNSS + 'gps,3\n')).status).toBe(201)
    expect((await listUserDeviceSessions(u.id))[0].gnss?.rows).toBe(3)
  })

  it('needs its track first (409) and at least one gps row (422)', async () => {
    const u = await makeUser('Gnss Early')
    const { deviceId } = await (await add(u.idToken)).json()
    const early = await send(u.idToken, deviceId, GNSS_NAME, GNSS)
    expect(early.status).toBe(409)
    expect(await early.json()).toMatchObject({ error: 'track_not_uploaded' })
    await send(u.idToken, deviceId, NAME, TRACK)
    const empty = await send(u.idToken, deviceId, GNSS_NAME, 'kind,utc_ms\nsky,\n')
    expect(empty.status).toBe(422)
    expect(await empty.json()).toEqual({ error: 'no_gnss_rows' })
  })

  it('leaves no pieces behind when the assembled file is refused', async () => {
    const u = await makeUser('Gnss Pieces')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const body = 'kind,utc_ms\nsky,\n'
    const sha = createHash('sha256').update(body).digest('hex')
    const piece = (n: number, chunk: string) => upload(req(`/api/account/devices/${deviceId}/sessions?filename=${GNSS_NAME}&part=${n}&parts=2&sha256=${sha}`, u.idToken, { body: chunk, type: 'text/csv' }), params(deviceId))
    expect((await piece(1, body.slice(0, 5))).status).toBe(202)
    expect((await piece(2, body.slice(5))).status).toBe(422)
    expect(await stagedUploadParts(deviceId, GNSS_NAME)).toEqual([])
  })

  it('sent in pieces, as any real file is, it is put together and the pieces go', async () => {
    const u = await makeUser('Gnss Whole')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const sha = createHash('sha256').update(GNSS).digest('hex')
    const piece = (n: number, chunk: string) => upload(req(`/api/account/devices/${deviceId}/sessions?filename=${GNSS_NAME}&part=${n}&parts=2&sha256=${sha}`, u.idToken, { body: chunk, type: 'text/csv' }), params(deviceId))
    expect((await piece(1, GNSS.slice(0, 20))).status).toBe(202)
    expect((await piece(2, GNSS.slice(20))).status).toBe(201)
    expect((await listUserDeviceSessions(u.id))[0].gnss?.rows).toBe(2)
    expect(await stagedUploadParts(deviceId, GNSS_NAME)).toEqual([])
  })

  it("can't be stored against someone else's recording", async () => {
    const u = await makeUser('Gnss Owner')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    expect(await storeDeviceGnss(deviceId, 'someone-else', NAME, GNSS, { rows: 2 })).toBe('no_track')
    expect((await listUserDeviceSessions(u.id))[0].gnss).toBeUndefined()
  })

  it('refuses a file over 8 MB', async () => {
    const u = await makeUser('Gnss Big')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const whole = 'gps,1\n'.repeat(1_500_000)   // 9 MB, in pieces each under the one-request limit
    const sha = createHash('sha256').update(whole).digest('hex')
    const third = whole.length / 3
    const piece = (n: number) => upload(req(`/api/account/devices/${deviceId}/sessions?filename=${GNSS_NAME}&part=${n}&parts=3&sha256=${sha}`, u.idToken, { body: whole.slice((n - 1) * third, n * third), type: 'text/csv' }), params(deviceId))
    expect((await piece(1)).status).toBe(202)
    expect((await piece(2)).status).toBe(202)
    const r = await piece(3)
    expect(r.status).toBe(413)
    expect(await r.json()).toEqual({ error: 'too_large' })
    expect((await listUserDeviceSessions(u.id))[0].gnss).toBeUndefined()
  })

  it('goes when the account does', async () => {
    const u = await makeUser('Gnss Eraser')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    await send(u.idToken, deviceId, GNSS_NAME, GNSS)
    await eraseUserDevices(u.id)
    expect(await listKeys(`devices/${deviceId}/sessions/`)).toEqual([])
  })

  it('is refused from a tracker', async () => {
    const r = await handleSessionUpload(new Request(`http://x/api/devices/sessions?filename=${GNSS_NAME}`, { method: 'POST', body: GNSS }), { deviceId: 'AABBCCDD', userId: 'u' } as DeviceAuth)
    expect(r.status).toBe(400)
  })
})

describe('adding a phone to the account', () => {
  it('adds it once: the same install asked again is the same phone', async () => {
    const u = await makeUser('Phone Owner')
    const first = await add(u.idToken)
    expect(first.status).toBe(201)
    const phone = await first.json()
    expect(phone).toEqual({ deviceId: phoneDeviceId(u.id, INSTALL), name: 'Android phone', model: 'phone-android' })
    expect(isPhoneId(phone.deviceId)).toBe(true)
    expect((await (await add(u.idToken)).json()).deviceId).toBe(phone.deviceId)
    expect((await listUserDevices(u.id)).map(d => d.deviceId)).toEqual([phone.deviceId])
  })

  it('makes a different phone for the same install on another account', async () => {
    const a = await makeUser('A'), b = await makeUser('B')
    expect((await (await add(a.idToken)).json()).deviceId).not.toBe((await (await add(b.idToken)).json()).deviceId)
  })

  it('names an iPhone as one', async () => {
    const u = await makeUser('iPhone Owner')
    expect((await (await add(u.idToken, { installId: INSTALL, model: 'phone-ios' })).json()).name).toBe('iPhone')
  })

  it('refuses a bad install ID or model, and anyone not signed in', async () => {
    const u = await makeUser('Careless')
    expect((await add(u.idToken, { installId: 'short', model: 'phone-android' })).status).toBe(400)
    expect((await add(u.idToken, { installId: INSTALL, model: 'tracker' })).status).toBe(400)
    expect((await add(u.idToken, { installId: '../../devices/x/metadata', model: 'phone-ios' })).status).toBe(400)
    expect((await add(null)).status).toBe(401)
  })

  it(`stops at ${MAX_PHONES} phones, with words to show`, async () => {
    const u = await makeUser('Many Phones')
    for (let i = 0; i < MAX_PHONES; i++) expect('error' in await addPhone(u.id, { installId: `install-number-${String(i).padStart(4, '0')}`, model: 'phone-ios' })).toBe(false)
    const res = await add(u.idToken)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/Remove one on Devices/)
  })

  it("never takes over another account's phone record, even on a matching ID", async () => {
    const victim = await makeUser('Victim'), attacker = await makeUser('Attacker')
    // As if the attacker had found an install ID whose ID lands on the victim's phone:
    // the record at that ID belongs to the victim.
    const deviceId = phoneDeviceId(attacker.id, INSTALL)
    const record = { deviceId, userId: victim.id, name: 'iPhone', model: 'phone-ios', firmware: '', linkedAt: '2026-11-01T07:00:00Z', lastSeenAt: '2026-11-01T07:00:00Z', tokenHash: '' }
    // Planted by key: no module call writes a record at an ID that another account's install would make.
    await putJson(`devices/${deviceId}/metadata.json`, record)
    const res = await add(attacker.idToken)
    expect(res.status).toBe(400)
    expect(await getUserDevice(victim.id, deviceId)).toEqual(record)
    expect(await listUserDevices(attacker.id)).toEqual([])
  })

  it('never lets a phone ID start a tracker claim', async () => {
    const u = await makeUser('Claimer')
    const id = phoneDeviceId(u.id, INSTALL)
    expect(isTrackerId(id)).toBe(false)
    expect(isDeviceId(id)).toBe(true)
    const res = await claim(new Request('http://x/api/devices/claim', { method: 'POST', body: JSON.stringify({ deviceId: id, model: 'm', firmware: 'f' }), headers: { 'content-type': 'application/json' } }))
    expect(res.status).toBe(400)
  })

  it('the browser-safe phone test agrees with the server one', () => {
    for (const id of ['P0123456789ABCDEF', 'PABCDEF0123456789', '435AC17C', 'P0123456789abcdef', 'P0123456789ABCDE', 'Q0123456789ABCDEF', 'P0123456789ABCDEF0', 'P0123456789A']) {
      expect(isPhoneDeviceId(id)).toBe(isPhoneId(id))
    }
  })
})

describe('uploading a phone recording', () => {
  it('becomes a paddle with stroke rate, and the answer carries no receipt', async () => {
    const u = await makeUser('Phone Paddler')
    const { deviceId } = await (await add(u.idToken)).json()

    const track = await send(u.idToken, deviceId, NAME, TRACK)
    expect(track.status).toBe(201)
    const t = await track.json()
    expect(t.points).toBeGreaterThan(0)
    expect(t).not.toHaveProperty('receipt')
    // The motion file goes under the tracker's upload name, `_imu.csv`.
    const motion = await send(u.idToken, deviceId, NAME.replace('.csv', '_imu.csv'), MOTION)
    expect(motion.status).toBe(201)
    await runJobs()

    const [rec] = await listUserDeviceSessions(u.id)
    expect(rec.deviceId).toBe(deviceId)
    expect(rec.motion?.rows).toBeGreaterThan(0)
    const paddle = (await getSession(u.id, trackerPaddleId(rec.sessionId)))!
    expect(paddle.source).toEqual({ type: 'device', deviceId, deviceSessionId: rec.sessionId })
    expect(paddle.result.avgSR).toBeGreaterThan(52)
    expect(paddle.result.avgSR).toBeLessThan(60)
  })

  it('answers 409 already_uploaded for a repeat, so the app can delete its copy', async () => {
    const u = await makeUser('Retrier')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const again = await send(u.idToken, deviceId, NAME, TRACK)
    expect(again.status).toBe(409)
    expect((await again.json()).error).toBe('already_uploaded')
  })

  it("won't take a recording for someone else's phone (404)", async () => {
    const owner = await makeUser('Owner'), other = await makeUser('Other')
    const { deviceId } = await (await add(owner.idToken)).json()
    expect((await send(other.idToken, deviceId, NAME, TRACK)).status).toBe(404)
    expect(await listUserDeviceSessions(other.id)).toEqual([])
  })

  it('a removed phone gets 404 until the app adds it again, then the same phone with its recordings', async () => {
    const u = await makeUser('Remover')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    const rm = await removeDevice(req('/api/account/devices', u.idToken, { method: 'DELETE', body: JSON.stringify({ deviceId }) }))
    expect(rm.status).toBe(200)
    expect((await send(u.idToken, deviceId, 'track_20261101_080000.csv', TRACK)).status).toBe(404)
    // Its recordings stay the owner's.
    expect(await listUserDeviceSessions(u.id)).toHaveLength(1)
    expect((await (await add(u.idToken)).json()).deviceId).toBe(deviceId)
    expect((await send(u.idToken, deviceId, 'track_20261101_080000.csv', TRACK)).status).toBe(201)
  })
})

describe('a phone on Devices', () => {
  it('is a phone card: never quiet, no firmware state', async () => {
    const u = await makeUser('Card Owner')
    const { deviceId } = await (await add(u.idToken)).json()
    const { summaries, devices } = await deviceList(u.id)
    expect(summaries).toEqual([expect.objectContaining({ deviceId, kind: 'phone', name: 'Android phone', quiet: false, firmwareState: 'unknown' })])
    expect(devices[0]).not.toHaveProperty('tokenHash')
    // Silent for a week: still not quiet.
    const week = Date.now() + 7 * 24 * 3600_000
    expect(trackerSummaries(devices, [], null, week)[0].quiet).toBe(false)
  })

  it('a removed phone with recordings is called Phone', () => {
    const [card] = trackerSummaries([], [{ sessionId: 's', deviceId: 'P0123456789ABCDEF', userId: 'u', filename: NAME, uploadedAt: '2026-11-01T07:00:00Z', points: 3 }], null)
    expect(card).toMatchObject({ name: 'Phone', kind: 'phone', linked: false })
  })
})

describe('personal data', () => {
  it('the export lists the phone and its recordings; erasure removes both', async () => {
    const u = await makeUser('Leaver')
    const { deviceId } = await (await add(u.idToken)).json()
    await send(u.idToken, deviceId, NAME, TRACK)
    await send(u.idToken, deviceId, NAME.replace('.csv', '_imu.csv'), MOTION)

    const exported = await exportUserDevices(u.id)
    expect(exported.trackers.map(d => d.deviceId)).toEqual([deviceId])
    expect(exported.trackers[0]).not.toHaveProperty('tokenHash')
    expect(exported.recordings.map(r => r.filename)).toEqual([NAME])

    // What DELETE /api/account runs for devices (account-data-complete.test.ts checks it does).
    await eraseUserDevices(u.id)
    expect(await listKeys(`devices/${deviceId}/`)).toEqual([])
    expect(await listUserDevices(u.id)).toEqual([])
  })
})

describe('a phone ID never reaches a tracker-only path', () => {
  it('claim, token, key enrolment and linking by token all refuse it', async () => {
    const u = await makeUser('Prober')
    const id = phoneDeviceId(u.id, INSTALL)
    const hash = createHash('sha256').update('token').digest('hex')
    const json = (body: object) => new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    expect((await tokenRoute(json({ deviceId: id, claimSecret: 's' }))).status).toBe(202)
    expect(await redeemToken(id, 's')).toEqual({ status: 'pending' })
    expect(await enrolDeviceKey(id, TEST_DEVICE_PUBKEY, 'cable')).toBe(false)
    expect(await linkByTokenHash(u.id, { deviceId: id, tokenHash: hash, model: 'm', firmware: 'f', signature: await linkProof(id, hash) })).toEqual({ error: 'bad_request' })
    const req2 = new NextRequest('http://x/api/account/devices/link-bluetooth', { method: 'POST', body: JSON.stringify({ deviceId: id, tokenHash: hash, model: 'm', firmware: 'f' }), headers: { authorization: `Bearer ${u.idToken}`, 'content-type': 'application/json' } })
    expect((await linkBluetooth(req2)).status).toBe(400)
    expect(await getUserDevice(u.id, id)).toBeNull()
  })
})

describe('the phone limit', () => {
  const fill = async (userId: string) => { for (let i = 0; i < MAX_PHONES; i++) await addPhone(userId, { installId: `install-number-${String(i).padStart(4, '0')}`, model: 'phone-ios' }) }
  it('a full account can still add a phone it already has', async () => {
    const u = await makeUser('Full')
    await fill(u.id)
    expect(await addPhone(u.id, { installId: 'install-number-0003', model: 'phone-ios' })).not.toHaveProperty('error')
  })
  it('removing one makes room', async () => {
    const u = await makeUser('Tidy')
    await fill(u.id)
    await revokeDevice(u.id, phoneDeviceId(u.id, 'install-number-0000'))
    expect((await add(u.idToken)).status).toBe(201)
  })
})

describe('a phone upload, the rest of the contract', () => {
  it("doesn't let headers change the phone's model or firmware", async () => {
    const u = await makeUser('Headers')
    const { deviceId } = await (await add(u.idToken)).json()
    const r = new NextRequest(`http://x/api/account/devices/${deviceId}/sessions?filename=${NAME}`, {
      method: 'POST', body: TRACK,
      headers: { authorization: `Bearer ${u.idToken}`, 'content-type': 'text/csv', 'x-device-model': 'lilygo', 'x-device-firmware': '9.9.9', 'x-paddlesnitch-app': 'ios/0.1.0' },
    })
    expect((await upload(r, params(deviceId))).status).toBe(201)
    expect(await getUserDevice(u.id, deviceId)).toMatchObject({ model: 'phone-android', firmware: '' })
  })

  it('takes compressed 64 KB pieces, says which it holds, and puts the file together', async () => {
    const u = await makeUser('Chunks')
    const { deviceId } = await (await add(u.idToken)).json()
    const whole = Buffer.from(trackCsv(3600, 9, { startMs: 400_000 }))
    const piece = 64 * 1024
    const pieces = Math.ceil(whole.length / piece)
    expect(pieces).toBeGreaterThan(1)
    const sha = createHash('sha256').update(whole).digest('hex')
    const send1 = (n: number) => upload(new NextRequest(`http://x/api/account/devices/${deviceId}/sessions?filename=${NAME}&part=${n}&parts=${pieces}&sha256=${sha}&enc=zlib`, {
      method: 'POST', body: deflateSync(whole.subarray((n - 1) * piece, n * piece)),
      headers: { authorization: `Bearer ${u.idToken}`, 'content-type': 'application/octet-stream' },
    }), params(deviceId))
    const first = await send1(1)
    expect(first.status).toBe(202)
    expect(Uploaded.safeParse(await first.json()).error?.issues).toBeUndefined()
    const held = await stagedParts(new NextRequest(`http://x/api/account/devices/${deviceId}/sessions?filename=${NAME}`, { headers: { authorization: `Bearer ${u.idToken}` } }), params(deviceId))
    expect((await held.json()).parts).toEqual([1])
    let last: Response | undefined
    for (let n = 2; n <= pieces; n++) last = await send1(n)
    expect(last!.status).toBe(201)
    expect(await listUserDeviceSessions(u.id)).toHaveLength(1)
  })

  it('refuses a motion file before its track (409 track_not_uploaded) and a track with no fix (422 no_points)', async () => {
    const u = await makeUser('Order')
    const { deviceId } = await (await add(u.idToken)).json()
    const early = await send(u.idToken, deviceId, NAME.replace('.csv', '_imu.csv'), MOTION)
    expect(early.status).toBe(409)
    expect((await early.json()).error).toBe('track_not_uploaded')
    const noFix = await send(u.idToken, deviceId, 'track_20261101_090000.csv', 'timestamp,lat,lon,tx_seq\n,,,1\n,,,2\n')
    expect(noFix.status).toBe(422)
    expect((await noFix.json()).error).toBe('no_points')
  })

  it("a phone's Tracker entry has no target version, even with a stable release", async () => {
    const u = await makeUser('Versions')
    await add(u.idToken)
    await publishFirmware('0.10.0', Buffer.from('a fake image'), { notes: 'n' })
    expect(await promoteFirmware('stable', '0.10.0')).toBe('ok')
    const { devices, stableVersion } = await deviceList(u.id)
    expect(stableVersion).toBe('0.10.0')
    expect(devices[0].targetVersion).toBeNull()
    expect(devices[0]).not.toHaveProperty('beta')
    expect(devices[0]).not.toHaveProperty('health')
  })
})

// The contract's fixtures (mobile/contract/fixtures/api) are written by hand; the
// apps test against them. Each must carry exactly the fields the real answer does.
const fixture = async (name: string) => JSON.parse(await (await import('fs/promises')).readFile(
  (await import('path')).join(__dirname, '../../../../mobile/contract/fixtures/api', name), 'utf8'))
describe('the phone fixtures match the real answers', () => {
  const keys = (o: object) => Object.keys(o).sort()

  it('add, upload a track and its motion, repeats, order, no fix, removed, held pieces', async () => {
    const u = await makeUser('Fixtures')
    const added = await add(u.idToken)
    const phone = await added.json()
    expect(keys(phone)).toEqual(keys(await fixture('account.phone.json')))

    const track = await (await send(u.idToken, phone.deviceId, NAME, TRACK)).json()
    expect(keys(track)).toEqual(keys(await fixture('account.phone-upload.json')))
    const motion = await (await send(u.idToken, phone.deviceId, NAME.replace('.csv', '_imu.csv'), MOTION)).json()
    expect(keys(motion)).toEqual(keys(await fixture('account.phone-upload.motion.json')))
    const gnss = await (await send(u.idToken, phone.deviceId, GNSS_NAME, GNSS)).json()
    expect(keys(gnss)).toEqual(keys(await fixture('account.phone-upload.gnss.json')))
    const again = await (await send(u.idToken, phone.deviceId, NAME, TRACK)).json()
    expect(again).toEqual({ ...await fixture('account.phone-upload.already-uploaded.json'), sessionId: track.sessionId })
    const early = await (await send(u.idToken, phone.deviceId, 'track_20261101_070211_imu.csv', MOTION)).json()
    expect(early).toEqual(await fixture('account.phone-upload.track-not-uploaded.json'))
    const noFix = await (await send(u.idToken, phone.deviceId, 'track_20261101_090000.csv', 'timestamp,lat,lon,tx_seq\n,,,1\n')).json()
    expect(noFix).toEqual(await fixture('account.phone-upload.no-points.json'))
    const piece = await (await upload(new NextRequest(`http://x/api/account/devices/${phone.deviceId}/sessions?filename=track_20261101_100000.csv&part=1&parts=4`, {
      method: 'POST', body: 'timestamp,lat,lon\n', headers: { authorization: `Bearer ${u.idToken}`, 'content-type': 'text/csv' },
    }), params(phone.deviceId))).json()
    expect(keys(piece)).toEqual(keys(await fixture('account.phone-upload.piece.json')))
    const held = await (await stagedParts(new NextRequest(`http://x/api/account/devices/${phone.deviceId}/sessions?filename=track_20261101_100000.csv`, { headers: { authorization: `Bearer ${u.idToken}` } }), params(phone.deviceId))).json()
    expect(keys(held)).toEqual(keys(await fixture('account.phone-upload.held.json')))

    const { summaries } = await deviceList(u.id)
    const fx = (await fixture('account.devices.with-phone.json')).summaries.find((s: { kind: string }) => s.kind === 'phone')
    expect(keys(summaries[0])).toEqual(keys(fx))

    for (let i = 0; i < MAX_PHONES; i++) await addPhone(u.id, { installId: `install-number-${String(i).padStart(4, '0')}`, model: 'phone-ios' })
    expect(await (await add(u.idToken, { installId: 'install-one-too-many', model: 'phone-ios' })).json()).toEqual(await fixture('account.phone.too-many.json'))

    await revokeDevice(u.id, phone.deviceId)
    expect(await (await send(u.idToken, phone.deviceId, 'track_20261101_110000.csv', TRACK)).json()).toEqual(await fixture('account.phone-upload.not-found.json'))
  })
})

describe('a deleted account', () => {
  it('answers 410 on both phone calls while its token still works, and writes nothing', async () => {
    const u = await makeUser('Deleted')
    const { deviceId } = await (await add(u.idToken)).json()
    const devicesBefore = await listUserDevices(u.id)
    await markAccountErased(u.id)
    const added = await add(u.idToken, { installId: 'another-install-0001', model: 'phone-ios' })
    expect(added.status).toBe(410)
    expect(await added.json()).toEqual(await fixture('account.phone.account-deleted.json'))
    expect(await listUserDevices(u.id)).toEqual(devicesBefore)
    const up = await send(u.idToken, deviceId, NAME, TRACK)
    expect(up.status).toBe(410)
    expect(await up.json()).toEqual(await fixture('account.phone-upload.account-deleted.json'))
    const piece = await upload(new NextRequest(`http://x/api/account/devices/${deviceId}/sessions?filename=${NAME}&part=1&parts=2`, {
      method: 'POST', body: 'timestamp,lat,lon\n', headers: { authorization: `Bearer ${u.idToken}`, 'content-type': 'text/csv' },
    }), params(deviceId))
    expect(piece.status).toBe(410)
    expect(await stagedUploadParts(deviceId, NAME)).toEqual([])
    expect(await listUserDeviceSessions(u.id)).toEqual([])
  })

  it('refuses a tracker recording relayed by the browser too', async () => {
    const u = await makeUser('Relay after delete')
    const tracker = '435AC17C'
    const tokenHash = 'a'.repeat(64)
    await linkByTokenHash(u.id, { deviceId: tracker, tokenHash, name: 't', model: 'm', firmware: 'f', signature: await linkProof(tracker, tokenHash) })
    await markAccountErased(u.id)
    expect((await send(u.idToken, tracker, NAME, TRACK)).status).toBe(410)
  })

  it('keeps the mark for two days (a token lives 24 h), then forgets it', async () => {
    const u = await makeUser('Long gone')
    // Planted by key: the marks are back-dated, which markAccountErased can't do.
    const at = (h: number) => putJson(`auth/erased/${createHash('sha256').update(u.id).digest('hex')}.json`, { state: 'done', at: new Date(Date.now() - h * 3600_000).toISOString() })
    await at(47)
    expect(await isAccountErased(u.id)).toBe(true)
    await at(49)
    expect(await isAccountErased(u.id)).toBe(false)
  })

  it('while the delete runs, the phone calls answer 503 and the app keeps its files', async () => {
    const u = await makeUser('Being deleted')
    const { deviceId } = await (await add(u.idToken)).json()
    await markAccountErasing(u.id)
    const up = await send(u.idToken, deviceId, NAME, TRACK)
    expect(up.status).toBe(503)
    expect(up.headers.get('retry-after')).toBe('60')
    expect(await up.json()).toEqual(await fixture('account.phone-upload.erasing.json'))
    expect((await add(u.idToken)).status).toBe(503)
    expect(await listUserDeviceSessions(u.id)).toEqual([])
  })

  it('a pending mark from a delete that died counts for 5 minutes only: then the account is live', async () => {
    const u = await makeUser('Survivor')
    // Planted by key: a back-dated mark, as a delete that died leaves it.
    await putJson(`auth/erased/${createHash('sha256').update(u.id).digest('hex')}.json`, { state: 'pending', at: new Date(Date.now() - 6 * 60_000).toISOString() })
    expect(await erasureState(u.id)).toBe('none')
    expect((await add(u.idToken)).status).toBe(201)
  })
})

describe('the deleted-account markers expire', () => {
  it('the bucket rule drops auth/erased/ after 2 days, matching the code', async () => {
    const fs = await import('fs/promises'); const path = await import('path')
    const stack = await fs.readFile(path.join(__dirname, '../../../../infra/lib/att-stack.ts'), 'utf8')
    const { ERASED_PREFIX } = await import('@paddlesnitch/core/erased')
    const rule = /id: 'expire-erased-account-markers',\s*prefix: '([^']+)',\s*expiration: cdk\.Duration\.days\((\d+)\)/.exec(stack)
    expect(rule?.[1]).toBe(ERASED_PREFIX)
    expect(Number(rule?.[2])).toBeGreaterThanOrEqual(2)
  })
})
