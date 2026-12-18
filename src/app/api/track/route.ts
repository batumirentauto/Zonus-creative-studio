import { NextRequest, NextResponse } from 'next/server'
import { insertVisit, listVisits } from '@/lib/zonusStore'

export const dynamic = 'force-dynamic'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function GET(req: NextRequest) {
  try {
    const limit = Math.min(Number(req.nextUrl.searchParams.get('limit')) || 5000, 20000)
    const visits = await listVisits(limit)
    return NextResponse.json(
      { success: true, count: visits.length, visits },
      { headers: { ...CORS, 'Cache-Control': 'no-store, max-age=0' } },
    )
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500, headers: CORS })
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = JSON.parse(await req.text())

    // Strict US-only: anything that is not explicitly US (Georgia, Russia, unknown...) is ignored.
    if (body.country_code !== 'US') {
      return NextResponse.json({ ignored: true, reason: 'Non-US visitor filtered out' }, { headers: CORS })
    }

    const record = await insertVisit({ ...body, country_code: 'US' })
    return NextResponse.json({ success: true, record }, { headers: CORS })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400, headers: CORS })
  }
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS })
}
