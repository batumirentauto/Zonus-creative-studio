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
        CREATE TABLE IF NOT EXISTS zonus_outreach (
          lead_id TEXT PRIMARY KEY,
          sent BOOLEAN NOT NULL DEFAULT false,
          note TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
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
  [k: string]: unknown
}

export async function insertVisit(v: VisitInput) {
  const pool = await getPool()
  const when = v.received_at && !isNaN(Date.parse(v.received_at)) ? v.received_at : new Date().toISOString()
  const r = await pool.query(
    `INSERT INTO zonus_visits (slug,title,city,region,ip,device,country_code,received_at,raw)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [v.slug ?? null, v.title ?? null, v.city ?? null, v.region ?? null, v.ip ?? null, v.device ?? null, v.country_code, when, JSON.stringify(v)],
  )
  return { id: String(r.rows[0].id), received_at: when }
}

export async function listVisits(limit = 5000) {
  const pool = await getPool()
  const r = await pool.query(
    `SELECT id,slug,title,city,region,ip,device,country_code,received_at
     FROM zonus_visits WHERE country_code = 'US' ORDER BY received_at DESC LIMIT $1`,
    [limit],
  )
  return r.rows.map((x: any) => ({ ...x, id: String(x.id), received_at: new Date(x.received_at).toISOString() }))
}

export async function listOutreach() {
  const pool = await getPool()
  const r = await pool.query(`SELECT lead_id, sent, note, updated_at FROM zonus_outreach`)
  const out: Record<string, { sent: boolean; note: string | null; updated_at: string }> = {}
  for (const row of r.rows) out[row.lead_id] = { sent: row.sent, note: row.note, updated_at: new Date(row.updated_at).toISOString() }
  return out
}

export async function setOutreach(leadId: string, sent: boolean, note?: string | null) {
  const pool = await getPool()
  await pool.query(
    `INSERT INTO zonus_outreach (lead_id, sent, note, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (lead_id) DO UPDATE SET sent = EXCLUDED.sent, note = COALESCE(EXCLUDED.note, zonus_outreach.note), updated_at = now()`,
    [leadId, sent, note ?? null],
  )
}
