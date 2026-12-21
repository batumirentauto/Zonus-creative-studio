import { NextRequest, NextResponse } from 'next/server'
import {
  listDialerCallEvents,
  listDialerCalls,
  upsertDialerCall,
  type DialerCallRecord,
} from '@/lib/zonusStore'

export const dynamic = 'force-dynamic'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function GET(req: NextRequest) {
  try {
    const manager = req.nextUrl.searchParams.get('manager')?.trim() || undefined
    const includeEvents = req.nextUrl.searchParams.get('includeEvents') === '1'
    const calls = await listDialerCalls(manager)
    const payload: Record<string, unknown> = {
      ok: true,
      storageBackend: 'PostgreSQL (zonus.co)',
      totalCalls: Object.keys(calls).length,
      calls,
    }
    if (includeEvents) {
      payload.events = await listDialerCallEvents(manager, 2000)
    }
    return NextResponse.json(payload, { headers: { ...CORS, 'Cache-Control': 'no-store' } })
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || 'DB error' }, { status: 500, headers: CORS })
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = JSON.parse(await req.text())
    if (Array.isArray(body.calls)) {
      let saved = 0
      for (const raw of body.calls) {
        if (!raw || typeof raw !== 'object') continue
        const phoneE164 = String(raw.phoneE164 || raw.phone || '').trim()
        const status = String(raw.status || '').trim()
        if (!phoneE164 || !status) continue
        await upsertDialerCall(
          {
            phoneE164,
            manager: String(raw.manager || 'unassigned'),
            company: String(raw.company || ''),
            owner: String(raw.owner || ''),
            phone: String(raw.phone || phoneE164),
            city: String(raw.city || ''),
            state: String(raw.state || ''),
            slug: String(raw.slug || ''),
            status,
            note: String(raw.note || ''),
            outgoingNumber: String(raw.outgoingNumber || ''),
            updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
          },
          Boolean(body.recordEvents),
        )
        saved++
      }
      return NextResponse.json(
        { ok: true, storageBackend: 'PostgreSQL (zonus.co)', saved },
        { headers: CORS },
      )
    }

    const raw = body.call || body
    const phoneE164 = String(raw?.phoneE164 || raw?.phone || '').trim()
    const status = String(raw?.status || '').trim()
    if (!phoneE164 || !status) {
      return NextResponse.json({ ok: false, error: 'phoneE164 and status required' }, { status: 400, headers: CORS })
    }
    const rec: DialerCallRecord = {
      phoneE164,
      manager: String(raw.manager || 'unassigned'),
      company: String(raw.company || ''),
      owner: String(raw.owner || ''),
      phone: String(raw.phone || phoneE164),
      city: String(raw.city || ''),
      state: String(raw.state || ''),
      slug: String(raw.slug || ''),
      status,
      note: String(raw.note || ''),
      outgoingNumber: String(raw.outgoingNumber || ''),
      updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
    }
    await upsertDialerCall(rec, body.recordEvent !== false)
    return NextResponse.json(
      { ok: true, storageBackend: 'PostgreSQL (zonus.co)', saved: 1 },
      { headers: CORS },
    )
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || 'Bad request' }, { status: 400, headers: CORS })
  }
}

export async function OPTIONS() {
  return NextResponse.json({}, { headers: CORS })
}
