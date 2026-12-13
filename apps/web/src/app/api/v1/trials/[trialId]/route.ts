// GET /api/v1/trials/{id}: one public trial and its course (#511). A trial an
// anonymous visitor can't see is 404, as on the site.
import { NextRequest } from 'next/server'
import { getCourse, getTrial } from '@/lib/catalogue'
import { canViewTrial } from '@/lib/permissions'
import { fail, ok, options, trialSummary } from '@/lib/api-v1'
import { canonicalBaseUrl } from '@paddlesnitch/core/url'

export const dynamic = 'force-dynamic'
export const OPTIONS = options

export async function GET(req: NextRequest, { params }: { params: Promise<{ trialId: string }> }) {
  const { trialId } = await params
  const trial = /^[A-Za-z0-9_-]{1,64}$/.test(trialId) ? await getTrial(trialId) : null
  if (!trial || !canViewTrial(trial, null)) return fail(404, 'not_found', 'No such public trial.')
  const course = await getCourse(trial.courseId)
  return ok({ trial: trialSummary(trial, course, canonicalBaseUrl(req)) })
}
