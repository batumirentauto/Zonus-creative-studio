import { NextRequest, NextResponse } from 'next/server'
import { listOutreach, setOutreach } from '@/lib/zonusStore'

export const dynamic = 'force-dynamic'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function GET() {
  try {
    const state = await listOutreach()
    return NextResponse.json({ success: true, state }, { headers: { ...CORS, 'Cache-Control': 'no-store' } })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500, headers: CORS })
  }
}

// Body: { id: "US-MED-001", sent: true, note?: "..." }  or  { bulk: { "US-MED-001": true, ... } }
export async function POST(req: NextRequest) {
  try {
    const body = JSON.parse(await req.text())
    if (body.bulk && typeof body.bulk === 'object') {
      for (const [id, sent] of Object.entries(body.bulk)) {
        if (typeof id === 'string' && id.length < 40) await setOutreach(id, !!sent)
      }
    } else if (typeof body.id === 'string' && body.id.length < 40) {
      await setOutreach(body.id, !!body.sent, body.note ?? null)
    } else {
      return NextResponse.json({ success: false, error: 'id required' }, { status: 400, headers: CORS })
    }
    return NextResponse.json({ success: true }, { headers: CORS })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400, headers: CORS })
  }
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS })
}
