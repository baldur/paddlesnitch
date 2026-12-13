import { getObject, devPresignValid } from '@paddlesnitch/core/storage'

// The local stand-in for an S3 presigned download (presignGetUrl in dev points
// at /api/devices/firmware/download). This module knows which keys it may
// serve: firmware images and prepared "Download my data" files (whose random
// name is in the signed key). Even signed, it must not become a way to read
// sessions or claims out of the data directory.

export type DevDownload =
  | { ok: true; body: Buffer; isExport: boolean }
  | { ok: false; error: 'not_found' | 'expired_or_invalid' }

export async function readDevDownload(key: string, exp: string | null, sig: string | null): Promise<DevDownload> {
  const isExport = /^exports\/[\w-]{1,64}\/[\w-]{21}\.json$/.test(key)
  if (!isExport && !/^firmware\/[\w.-]{1,40}\/firmware\.bin$/.test(key)) return { ok: false, error: 'not_found' }
  if (!devPresignValid(key, exp, sig)) return { ok: false, error: 'expired_or_invalid' }
  const body = await getObject(key)
  return body ? { ok: true, body, isExport } : { ok: false, error: 'not_found' }
}
