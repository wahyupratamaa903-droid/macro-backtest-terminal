import { neon } from '@neondatabase/serverless';

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL belum diatur di Environment Variables Vercel');
  }
  return neon(url);
}

export async function ensureTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS backtest_runs (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      date_range TEXT NOT NULL,
      total_trades INTEGER NOT NULL DEFAULT 0,
      win_rate NUMERIC(6,2) NOT NULL DEFAULT 0,
      net_pips NUMERIC(10,2) NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      payload JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}
