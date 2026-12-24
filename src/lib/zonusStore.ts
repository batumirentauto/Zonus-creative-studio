import configPromise from '@payload-config'
import { getPayload } from 'payload'

/**
 * Persistent storage for visit tracking and outreach state.
 * Uses the site's Postgres (survives deploys). Tables are created lazily and
 * are independent from Payload collections.
 */
let ready: Promise<any> | null = null

async function getPool(): Promise<any> {
  if (!ready) {
    ready = (async () => {
      const payload = await getPayload({ config: configPromise })
      const pool = (payload.db as any).pool
      if (!pool) throw new Error('Postgres pool unavailable')
      await pool.query(`
        CREATE TABLE IF NOT EXISTS zonus_visits (
          id BIGSERIAL PRIMARY KEY,
          slug TEXT,
          title TEXT,
          city TEXT,
          region TEXT,
          ip TEXT,
          device TEXT,
          country_code TEXT NOT NULL,
          received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          raw JSONB
        );
        CREATE INDEX IF NOT EXISTS zonus_visits_received_idx ON zonus_visits (received_at DESC);
        CREATE INDEX IF NOT EXISTS zonus_visits_slug_idx ON zonus_visits (slug);
        ALTER TABLE zonus_visits ADD COLUMN IF NOT EXISTS session_id TEXT;
        ALTER TABLE zonus_visits ADD COLUMN IF NOT EXISTS duration_sec INTEGER;
        ALTER TABLE zonus_visits ADD COLUMN IF NOT EXISTS max_scroll_pct INTEGER;
        CREATE INDEX IF NOT EXISTS zonus_visits_session_idx ON zonus_visits (session_id);
        CREATE TABLE IF NOT EXISTS zonus_outreach (
          lead_id TEXT PRIMARY KEY,
          sent BOOLEAN NOT NULL DEFAULT false,
          note TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          sent_at TIMESTAMPTZ
        );
        ALTER TABLE zonus_outreach ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
        UPDATE zonus_outreach SET sent_at = updated_at WHERE sent = true AND sent_at IS NULL;
        CREATE TABLE IF NOT EXISTS zonus_dialer_calls (
          phone_e164 TEXT PRIMARY KEY,
          manager TEXT NOT NULL DEFAULT 'unassigned',
          company TEXT NOT NULL DEFAULT '',
          owner TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          city TEXT NOT NULL DEFAULT '',
          state TEXT NOT NULL DEFAULT '',
          slug TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          outgoing_number TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS zonus_dialer_calls_manager_idx ON zonus_dialer_calls (manager);
        CREATE TABLE IF NOT EXISTS zonus_dialer_call_events (
          id BIGSERIAL PRIMARY KEY,
          phone_e164 TEXT NOT NULL,
          manager TEXT NOT NULL DEFAULT 'unassigned',
          company TEXT NOT NULL DEFAULT '',
          slug TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          outgoing_number TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS zonus_dialer_call_events_mgr_idx ON zonus_dialer_call_events (manager, created_at DESC);
      `)
      return pool
    })().catch((e) => {
      ready = null
      throw e
    })
  }
  return ready
}

export type VisitInput = {
  slug?: string
  title?: string
  city?: string
  region?: string
  ip?: string
  device?: string
  country_code: string
  received_at?: string
  session_id?: string
  duration_sec?: number
  max_scroll_pct?: number
  event?: string
  [k: string]: unknown
}

export async function insertVisit(v: VisitInput) {
  const pool = await getPool()
  const dur = typeof v.duration_sec === 'number' && Number.isFinite(v.duration_sec) ? Math.max(0, Math.min(86400, Math.round(v.duration_sec))) : null
  const scr = typeof v.max_scroll_pct === 'number' && Number.isFinite(v.max_scroll_pct) ? Math.max(0, Math.min(100, Math.round(v.max_scroll_pct))) : null
  const sid = typeof v.session_id === 'string' && v.session_id.length > 0 && v.session_id.length <= 120 ? v.session_id : null

  if (v.event === 'engagement' && sid) {
    const upd = await pool.query(
      `UPDATE zonus_visits
       SET duration_sec = GREATEST(COALESCE(duration_sec, 0), COALESCE($2, 0)),
           max_scroll_pct = GREATEST(COALESCE(max_scroll_pct, 0), COALESCE($3, 0))
       WHERE session_id = $1
       RETURNING id`,
      [sid, dur, scr],
    )
    return { id: upd.rows[0] ? String(upd.rows[0].id) : null, updated: upd.rowCount > 0 }
  }

  const when = v.received_at && !isNaN(Date.parse(v.received_at)) ? v.received_at : new Date().toISOString()
  const r = await pool.query(
    `INSERT INTO zonus_visits (slug,title,city,region,ip,device,country_code,received_at,raw,session_id,duration_sec,max_scroll_pct)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [v.slug ?? null, v.title ?? null, v.city ?? null, v.region ?? null, v.ip ?? null, v.device ?? null, v.country_code, when, JSON.stringify(v), sid, dur, scr],
  )
  return { id: String(r.rows[0].id), received_at: when }
}

export async function listVisits(limit = 5000) {
  const pool = await getPool()
  const r = await pool.query(
    `SELECT id,slug,title,city,region,ip,device,country_code,received_at,duration_sec,max_scroll_pct
     FROM zonus_visits WHERE country_code = 'US' ORDER BY received_at DESC LIMIT $1`,
    [limit],
  )
  return r.rows.map((x: any) => ({ ...x, id: String(x.id), received_at: new Date(x.received_at).toISOString() }))
}

export async function listOutreach() {
  const pool = await getPool()
  const r = await pool.query(`SELECT lead_id, sent, note, updated_at, sent_at FROM zonus_outreach`)
  const out: Record<string, { sent: boolean; note: string | null; updated_at: string; sent_at: string | null }> = {}
  for (const row of r.rows) {
    out[row.lead_id] = {
      sent: row.sent,
      note: row.note,
      updated_at: new Date(row.updated_at).toISOString(),
      sent_at: row.sent_at ? new Date(row.sent_at).toISOString() : null,
    }
  }
  return out
}

export async function setOutreach(leadId: string, sent: boolean, note?: string | null) {
  const pool = await getPool()
  await pool.query(
    `INSERT INTO zonus_outreach (lead_id, sent, note, updated_at, sent_at)
     VALUES ($1,$2,$3,now(), CASE WHEN $2 THEN now() ELSE NULL END)
     ON CONFLICT (lead_id) DO UPDATE SET
       sent = EXCLUDED.sent,
       note = COALESCE(EXCLUDED.note, zonus_outreach.note),
       updated_at = now(),
       sent_at = CASE WHEN EXCLUDED.sent THEN COALESCE(zonus_outreach.sent_at, now()) ELSE NULL END`,
    [leadId, sent, note ?? null],
  )
}

export type DialerCallRecord = {
  phoneE164: string
  manager: string
  company?: string
  owner?: string
  phone?: string
  city?: string
  state?: string
  slug?: string
  status: string
  note?: string
  outgoingNumber?: string
  updatedAt?: string
}

export async function upsertDialerCall(rec: DialerCallRecord, recordEvent = true) {
  const pool = await getPool()
  const updatedAt =
    rec.updatedAt && !isNaN(Date.parse(rec.updatedAt)) ? rec.updatedAt : new Date().toISOString()
  await pool.query(
    `INSERT INTO zonus_dialer_calls
       (phone_e164, manager, company, owner, phone, city, state, slug, status, note, outgoing_number, updated_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
     ON CONFLICT (phone_e164) DO UPDATE SET
       manager = EXCLUDED.manager,
       company = CASE WHEN EXCLUDED.company <> '' THEN EXCLUDED.company ELSE zonus_dialer_calls.company END,
       owner = CASE WHEN EXCLUDED.owner <> '' THEN EXCLUDED.owner ELSE zonus_dialer_calls.owner END,
       phone = CASE WHEN EXCLUDED.phone <> '' THEN EXCLUDED.phone ELSE zonus_dialer_calls.phone END,
       city = CASE WHEN EXCLUDED.city <> '' THEN EXCLUDED.city ELSE zonus_dialer_calls.city END,
       state = CASE WHEN EXCLUDED.state <> '' THEN EXCLUDED.state ELSE zonus_dialer_calls.state END,
       slug = CASE WHEN EXCLUDED.slug <> '' THEN EXCLUDED.slug ELSE zonus_dialer_calls.slug END,
       status = EXCLUDED.status,
       note = EXCLUDED.note,
       outgoing_number = CASE WHEN EXCLUDED.outgoing_number <> '' THEN EXCLUDED.outgoing_number ELSE zonus_dialer_calls.outgoing_number END,
       updated_at = GREATEST(zonus_dialer_calls.updated_at, EXCLUDED.updated_at)`,
    [
      rec.phoneE164,
      (rec.manager || 'unassigned').toLowerCase(),
      rec.company || '',
      rec.owner || '',
      rec.phone || rec.phoneE164,
      rec.city || '',
      rec.state || '',
      rec.slug || '',
      rec.status,
      rec.note || '',
      rec.outgoingNumber || '',
      updatedAt,
    ],
  )
  if (recordEvent) {
    await pool.query(
      `INSERT INTO zonus_dialer_call_events
         (phone_e164, manager, company, slug, status, note, outgoing_number, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now())`,
      [
        rec.phoneE164,
        (rec.manager || 'unassigned').toLowerCase(),
        rec.company || '',
        rec.slug || '',
        rec.status,
        rec.note || '',
        rec.outgoingNumber || '',
      ],
    )
  }
}

export async function listDialerCalls(manager?: string) {
  const pool = await getPool()
  const r = manager
    ? await pool.query(
        `SELECT phone_e164, manager, company, owner, phone, city, state, slug, status, note, outgoing_number, updated_at
         FROM zonus_dialer_calls WHERE lower(manager) = lower($1) ORDER BY updated_at DESC`,
        [manager],
      )
    : await pool.query(
        `SELECT phone_e164, manager, company, owner, phone, city, state, slug, status, note, outgoing_number, updated_at
         FROM zonus_dialer_calls ORDER BY updated_at DESC`,
      )
  const out: Record<string, DialerCallRecord> = {}
  for (const row of r.rows) {
    out[row.phone_e164] = {
      phoneE164: row.phone_e164,
      manager: row.manager,
      company: row.company,
      owner: row.owner,
      phone: row.phone,
      city: row.city,
      state: row.state,
      slug: row.slug,
      status: row.status,
      note: row.note,
      outgoingNumber: row.outgoing_number,
      updatedAt: new Date(row.updated_at).toISOString(),
    }
  }
  return out
}

export async function listDialerCallEvents(manager?: string, limit = 1000) {
  const pool = await getPool()
  const r = manager
    ? await pool.query(
        `SELECT id, phone_e164, manager, company, slug, status, note, outgoing_number, created_at
         FROM zonus_dialer_call_events WHERE lower(manager) = lower($1) ORDER BY created_at DESC LIMIT $2`,
        [manager, limit],
      )
    : await pool.query(
        `SELECT id, phone_e164, manager, company, slug, status, note, outgoing_number, created_at
         FROM zonus_dialer_call_events ORDER BY created_at DESC LIMIT $1`,
        [limit],
      )
  return r.rows.map((x: any) => ({
    id: String(x.id),
    phoneE164: x.phone_e164,
    manager: x.manager,
    company: x.company,
    slug: x.slug,
    status: x.status,
    note: x.note,
    outgoingNumber: x.outgoing_number,
    createdAt: new Date(x.created_at).toISOString(),
  }))
}
