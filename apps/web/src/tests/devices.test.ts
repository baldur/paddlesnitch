// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { makeDataDir, cleanDataDir, makeUser } from './helpers'
import { provedPoll } from './device-proof'

vi.mock('next/headers', () => ({ cookies: vi.fn() }))

import { POST as claim } from '@/app/api/devices/claim/route'
import { POST as token } from '@/app/api/devices/token/route'
import { POST as link } from '@/app/api/account/devices/link/route'
import { GET as listDevices, DELETE as revokeDevice } from '@/app/api/account/devices/route'
import { POST as uploadSession } from '@/app/api/devices/sessions/route'
import { getDeviceAuth } from '@/lib/auth'
import { createClaim, linkClaim } from '@/lib/devices'
import { getJson, listKeys } from '@/lib/storage'
import { cookies } from 'next/headers'

let dataDir: string
beforeEach(async () => { dataDir = await makeDataDir() })
afterEach(async () => { await cleanDataDir(dataDir); vi.restoreAllMocks() })

function mockAuth(idToken: string | null) {
  vi.mocked(cookies).mockResolvedValue({
    get: (name: string) => (name === 'tt_id' && idToken ? { name, value: idToken } : undefined),
  } as ReturnType<typeof cookies> extends Promise<infer T> ? T : never)
}
const jreq = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
const bearer = (t: string) => new Request('http://x', { headers: { authorization: `Bearer ${t}` } })

const DEVICE = '5A43CA48'
// A second, distinct device. Claims are keyed by deviceId now, so any test
// needing two simultaneously-live claims needs two devices.
const OTHER_DEVICE = '5A43CA49'

describe('device pairing (#212 device-uplink)', () => {
  it('claim → link → token issues a token exactly once; a second token call is 410', async () => {
    const u = await makeUser('Device Owner')

    const claimRes = await claim(jreq({ deviceId: DEVICE, model: 'lilygo-tbeam-s3-supreme', firmware: '0.3.0' }))
    expect(claimRes.status).toBe(200)
    const { claimCode, claimSecret } = await claimRes.json()
    expect(claimCode).toMatch(/^[0-9A-HJ-NP-Z]{6}$/) // safe alphabet, no 0/O/1/I/U/V

    // before the user enters the code, the correct secret still only gets "pending"
    const early = await token(jreq(await provedPoll(DEVICE, claimSecret)))
    expect(early.status).toBe(202)

    mockAuth(u.idToken)
    const linkRes = await link(jreq({ claimCode, name: "Baldur's tracker" }))
    expect(linkRes.status).toBe(200)
    expect((await linkRes.json()).deviceId).toBe(DEVICE)

    const tok = await token(jreq(await provedPoll(DEVICE, claimSecret)))
    expect(tok.status).toBe(200)
    const body = await tok.json()
    expect(body.deviceToken).toBeTruthy()
    expect(body.userId).toBe(u.id)

    // consumed — a retry after the claim is gone returns 410
    const again = await token(jreq(await provedPoll(DEVICE, claimSecret)))
    expect(again.status).toBe(410)
  })

  it('a wrong claimSecret returns 202 (pending), never revealing the claim exists', async () => {
    const u = await makeUser('Owner Two')
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    mockAuth(u.idToken)
    await link(jreq({ claimCode }))
    const res = await token(jreq({ deviceId: DEVICE, claimSecret: `${claimSecret}tampered` }))
    expect(res.status).toBe(202)
    expect((await res.json()).status).toBe('pending')
  })

  it('an expired claim is 410 from token and rejected by link (mock the clock)', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-09-05T12:00:00Z'))
      // TWO DEVICES, deliberately. Claims are keyed by deviceId, so a second
      // claim for the same device supersedes the first (covered separately
      // below) and this test would then be asserting the wrong thing.
      const forToken = await createClaim(DEVICE, 'm', 'f')
      const forLink = await createClaim(OTHER_DEVICE, 'm', 'f')
      vi.setSystemTime(new Date('2026-09-05T12:11:00Z')) // +11 min, past the 10-min TTL

      const tok = await token(jreq(await provedPoll(DEVICE, forToken.claimSecret)))
      expect(tok.status).toBe(410)

      const linkErr = await linkClaim(forLink.claimCode, 'user-x')
      expect(linkErr).toEqual({ error: 'claim_expired' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('getDeviceAuth resolves a valid token and rejects a revoked / missing one; it never reads cookies', async () => {
    const u = await makeUser('Owner Three')
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    mockAuth(u.idToken)
    await link(jreq({ claimCode }))
    const { deviceToken } = await (await token(jreq(await provedPoll(DEVICE, claimSecret)))).json()

    // valid bearer → device principal
    expect(await getDeviceAuth(bearer(deviceToken))).toEqual({ deviceId: DEVICE, userId: u.id })
    // no header / unknown token → null (a device token is not a browser session)
    expect(await getDeviceAuth(new Request('http://x'))).toBeNull()
    expect(await getDeviceAuth(bearer('not-a-real-token'))).toBeNull()

    // the device shows up in the owner's list
    mockAuth(u.idToken)
    const list = await (await listDevices(new Request("http://x/api/account/devices"))).json()
    expect(list.devices.map((d: { deviceId: string }) => d.deviceId)).toContain(DEVICE)

    // revoke → the token stops working
    mockAuth(u.idToken)
    expect((await revokeDevice(jreq({ deviceId: DEVICE }))).status).toBe(200)
    expect(await getDeviceAuth(bearer(deviceToken))).toBeNull()
  })

  it('never ships tokenHash to the browser', async () => {
    // The device record stores sha256(deviceToken) so the owner can revoke it.
    // That digest authenticates nothing client-side and belongs nowhere near a
    // browser bundle — the list endpoint projects an explicit field set.
    const u = await makeUser('Owner Four')
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    mockAuth(u.idToken)
    await link(jreq({ claimCode }))
    await token(jreq(await provedPoll(DEVICE, claimSecret)))

    mockAuth(u.idToken)
    const { devices } = await (await listDevices(new Request("http://x/api/account/devices"))).json()
    expect(devices).toHaveLength(1)
    expect(Object.keys(devices[0]).sort()).toEqual(['deviceId', 'firmware', 'lastSeenAt', 'linkedAt', 'model', 'name', 'targetVersion'])
  })

  it('a second claim supersedes the first for that device, and the old code dies with it', async () => {
    // Claims are keyed by deviceId, so a device can only ever have ONE
    // outstanding claim. That is what makes redemption a single read instead of
    // a scan of every claim in the bucket, and it means a flood of claim
    // requests for one device overwrites rather than accumulating.
    const u = await makeUser('Superseded')
    const first = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    const second = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    expect(second.claimCode).not.toBe(first.claimCode)

    // The old code no longer resolves to anything — otherwise someone who saw
    // an earlier code could type it and capture the device's current claim.
    expect(await linkClaim(first.claimCode, u.id)).toEqual({ error: 'unknown_code' })

    // The old secret is equally dead, and says `pending` like every other
    // non-match rather than revealing that it was once real.
    const stale = await token(jreq(await provedPoll(DEVICE, first.claimSecret)))
    expect(stale.status).toBe(202)

    // The current claim still works end to end.
    expect(await linkClaim(second.claimCode, u.id)).toMatchObject({ deviceId: DEVICE })
    const ok = await token(jreq(await provedPoll(DEVICE, second.claimSecret)))
    expect(ok.status).toBe(200)
  })

  it('redeeming a claim consumes its code, so the code cannot be reused', async () => {
    const u = await makeUser('Consumed Code')
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
    mockAuth(u.idToken)
    await link(jreq({ claimCode }))
    expect((await token(jreq(await provedPoll(DEVICE, claimSecret)))).status).toBe(200)
    // The code index is dropped the moment the token is issued.
    expect(await linkClaim(claimCode, u.id)).toEqual({ error: 'unknown_code' })
  })

  // Security audit 2026-09. Each helper: claim, link as `u`, collect the token.
  async function pair(u: { idToken: string }, deviceId = DEVICE) {
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId, model: 'm', firmware: 'f' }))).json()
    mockAuth(u.idToken)
    const linked = await link(jreq({ claimCode }))
    if (linked.status !== 200) return { linked, deviceToken: undefined as string | undefined }
    const { deviceToken } = await (await token(jreq(await provedPoll(deviceId, claimSecret)))).json()
    return { linked, deviceToken: deviceToken as string }
  }

  it('re-adding a tracker cancels its previous token (a reset tracker must not keep the old one)', async () => {
    const u = await makeUser('Re-adder')
    const first = await pair(u)
    const second = await pair(u)
    expect(await getDeviceAuth(bearer(second.deviceToken!))).toEqual({ deviceId: DEVICE, userId: u.id })
    expect(await getDeviceAuth(bearer(first.deviceToken!))).toBeNull()
    // By key: no stale token record is left behind in storage.
    expect(await listKeys('device-tokens/')).toHaveLength(1)
  })

  it('a tracker on one account cannot be added to another until its owner removes it', async () => {
    const owner = await makeUser('Owner')
    const other = await makeUser('Someone Else')
    const mine = await pair(owner)
    // Anyone can start a claim for a known deviceId (it is not a secret) ...
    const taken = await pair(other)
    expect(taken.linked.status).toBe(409)
    expect((await taken.linked.json()).error).toBe('owned_elsewhere')
    // ... but the owner keeps the tracker and its token.
    expect(await getDeviceAuth(bearer(mine.deviceToken!))).toEqual({ deviceId: DEVICE, userId: owner.id })
    // Once the owner removes it, it can be added elsewhere (a tracker changing hands).
    mockAuth(owner.idToken)
    expect((await revokeDevice(jreq({ deviceId: DEVICE }))).status).toBe(200)
    const after = await pair(other)
    expect(after.linked.status).toBe(200)
    expect(await getDeviceAuth(bearer(after.deviceToken!))).toEqual({ deviceId: DEVICE, userId: other.id })
  })

  it('using a token does not rewrite it (a removed tracker could come back mid-sync)', async () => {
    const u = await makeUser('Syncer')
    const { deviceToken } = await pair(u)
    // By key: the point is that the stored record isn't rewritten.
    const [key] = await listKeys('device-tokens/')
    const before = await getJson(key)
    await getDeviceAuth(bearer(deviceToken!))
    expect(await getJson(key)).toEqual(before)
  })

  it('limits how many codes one account can try', async () => {
    const u = await makeUser('Guesser')
    mockAuth(u.idToken)
    let last = 0
    for (let i = 0; i < 25; i++) last = (await link(jreq({ claimCode: 'ZZZZZZ' }))).status
    expect(last).toBe(429)
  })

  it('rejects a malformed deviceId at claim', async () => {
    expect((await claim(jreq({ deviceId: 'nope', model: 'm', firmware: 'f' }))).status).toBe(400)
  })
})

// Mint a real device token via the pairing flow, so upload tests use the same
// auth path a device would.
async function boundToken(u: { id: string; idToken: string }): Promise<string> {
  const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: DEVICE, model: 'm', firmware: 'f' }))).json()
  mockAuth(u.idToken)
  await link(jreq({ claimCode }))
  return (await (await token(jreq(await provedPoll(DEVICE, claimSecret)))).json()).deviceToken
}
const csvReq = (filename: string, csv: string, deviceToken: string) =>
  new Request(`http://x/api/devices/sessions?filename=${filename}`, {
    method: 'POST', body: csv, headers: { authorization: `Bearer ${deviceToken}`, 'content-type': 'text/csv' },
  })

const DEVICE_CSV = [
  'timestamp,lat,lon,tx_seq,battery',
  '2026-09-05T09:00:00Z,51.4600,-0.9300,1,4.05',
  '2026-09-05T09:00:01Z,51.4601,-0.9301,2,4.05',
  '2026-09-05T09:00:02Z,51.4602,-0.9302,3,4.04',
  '2026-09-05T09:00:03Z,51.4603,-0.9303,4,4.04',
].join('\n')

describe('device session upload (device-uplink P2)', () => {
  it('device CSV parses without a device-specific parser', async () => {
    const u = await makeUser('Uploader')
    const dt = await boundToken(u)
    const res = await uploadSession(csvReq('track_0005.csv', DEVICE_CSV, dt))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.points).toBe(4)
    expect(body.sessionId).toBeTruthy()
    expect(body.distanceMetres).toBeGreaterThan(0)
  })

  it('a tracker sitting still stores ~0 m, not the distance GPS jitter invents', async () => {
    const u = await makeUser('Jetty')
    const dt = await boundToken(u)
    // Ten minutes at 1 Hz on a jetty: each fix wobbles ~1 m either side of one spot.
    const rows = ['timestamp,lat,lon']
    const t0 = Date.parse('2026-09-05T09:00:00Z')
    for (let i = 0; i < 600; i++) {
      const lat = 51.46 + (i % 2 === 0 ? 0.00001 : -0.00001)
      rows.push(`${new Date(t0 + i * 1000).toISOString()},${lat.toFixed(6)},-0.930000`)
    }
    const body = await (await uploadSession(csvReq('track_0020.csv', rows.join('\n'), dt))).json()
    // A raw sum of every fix here comes to about 1.3 km.
    expect(body.distanceMetres).toBeLessThan(20)
  })

  it('unfixed rows do not become Null Island points', async () => {
    const u = await makeUser('Indoor')
    const dt = await boundToken(u)
    const indoor = 'timestamp,lat,lon,tx_seq\n,,,\n,,,\n' // no GPS fix → empty lat/lon
    const res = await uploadSession(csvReq('track_0001.csv', indoor, dt))
    expect(res.status).toBe(422) // no usable points; device marks uploaded and stops retrying
  })

  it('re-uploading the same deviceId+filename returns 409 and does not duplicate', async () => {
    const u = await makeUser('Retry')
    const dt = await boundToken(u)
    expect((await uploadSession(csvReq('track_0007.csv', DEVICE_CSV, dt))).status).toBe(201)
    expect((await uploadSession(csvReq('track_0007.csv', DEVICE_CSV, dt))).status).toBe(409)
  })

  it('rejects an unknown/absent device token with 401', async () => {
    expect((await uploadSession(csvReq('track_0001.csv', DEVICE_CSV, 'bogus'))).status).toBe(401)
  })
})

const MOTION_CSV = [
  'ms,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps',
  '1000,0.01,0.02,1.00,4.0,20.0,8.0',
  '1100,0.01,0.03,1.00,3.0,-18.0,7.0',
  '1200,0.02,0.02,0.99,2.0,19.0,6.0',
].join('\n')

describe('motion sidecar upload', () => {
  it('attaches a sidecar to the track it belongs to', async () => {
    const u = await makeUser('Motion')
    const dt = await boundToken(u)
    const trackRes = await uploadSession(csvReq('track_20260913_081130.csv', DEVICE_CSV, dt))
    const { sessionId } = await trackRes.json()

    const res = await uploadSession(csvReq('track_20260913_081130_imu.csv', MOTION_CSV, dt))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.sessionId).toBe(sessionId)   // same session, not a new one
    expect(body.motionRows).toBe(3)
  })

  it('does not run the sidecar through parseTrace — it has no position at all', async () => {
    // Left to parseTrace this is a 422 "no points". The sidecar is extra channels
    // for an existing paddle, not a paddle.
    const u = await makeUser('NoPos')
    const dt = await boundToken(u)
    await uploadSession(csvReq('track_0009.csv', DEVICE_CSV, dt))
    const res = await uploadSession(csvReq('track_0009_imu.csv', MOTION_CSV, dt))
    expect(res.status).toBe(201)
  })

  it('returns 409 when the track has not been uploaded yet, so the device retries', async () => {
    // NOT 404: the ordering is tracks-then-sidecars, and a sidecar arriving first
    // must be retried rather than dropped.
    const u = await makeUser('Orphan')
    const dt = await boundToken(u)
    const res = await uploadSession(csvReq('track_9999_imu.csv', MOTION_CSV, dt))
    expect(res.status).toBe(409)
    expect((await res.json()).trackFilename).toBe('track_9999.csv')
  })

  it('rejects a sidecar with no parseable rows', async () => {
    const u = await makeUser('EmptyMotion')
    const dt = await boundToken(u)
    await uploadSession(csvReq('track_0011.csv', DEVICE_CSV, dt))
    const res = await uploadSession(csvReq('track_0011_imu.csv', 'ms,ax_g\nrubbish\n', dt))
    expect(res.status).toBe(422)
  })

  it('will not attach a sidecar to another user’s session', async () => {
    const owner = await makeUser('Owner')
    const dt = await boundToken(owner)
    await uploadSession(csvReq('track_0013.csv', DEVICE_CSV, dt))

    // A second device, bound to a different account, naming the same file.
    const other = await makeUser('Other')
    const { claimCode, claimSecret } = await (await claim(jreq({ deviceId: 'AABBCCDD', model: 'm', firmware: 'f' }))).json()
    mockAuth(other.idToken)
    await link(jreq({ claimCode }))
    const otherToken = (await (await token(jreq(await provedPoll('AABBCCDD', claimSecret)))).json()).deviceToken

    const res = await uploadSession(csvReq('track_0013_imu.csv', MOTION_CSV, otherToken))
    expect(res.status).toBe(409)   // its own device has no such track
  })
})
