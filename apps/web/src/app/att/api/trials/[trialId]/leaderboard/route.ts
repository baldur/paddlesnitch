import { NextRequest, NextResponse } from 'next/server'
import { getTrial } from '@/lib/catalogue'
import { getLeaderboard } from '@/lib/leaderboard'
import { getRequestUser } from '@/lib/auth'
import { canViewTrial } from '@/lib/permissions'
import { getUserGroupIds } from '@/lib/groups'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ trialId: string }> }
) {
  const { trialId } = await params
  const trial = await getTrial(trialId)
  if (!trial) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const viewer = await getRequestUser(req)
  const viewerGroupIds = viewer ? new Set(await getUserGroupIds(viewer.id)) : undefined
  if (!canViewTrial(trial, viewer, viewerGroupIds)) {
    // Same not-found camouflage as the trial detail route: don't leak
    // existence of a private trial through its leaderboard endpoint.
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const leaderboard = await getLeaderboard(trialId)
  return NextResponse.json(leaderboard)
}
