import { getSql, ensureTables } from './_lib/neon-db.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  try {
    const sql = getSql();
    await ensureTables(sql);

    if (req.method === 'GET') {
      const shareId = Number(req.query?.id || 0);
      if (shareId > 0) {
        const found = await sql`
          SELECT id, title, date_range, total_trades, win_rate, net_pips, notes, payload, created_at
          FROM backtest_runs
          WHERE id = ${shareId}
          LIMIT 1
        `;
        if (!found.length) {
          return res.status(404).json({ ok: false, error: 'Tautan hasil backtest tidak ditemukan' });
        }
        return res.status(200).json({ ok: true, item: found[0] });
      }

      const rows = await sql`
        SELECT id, title, date_range, total_trades, win_rate, net_pips, notes, created_at
        FROM backtest_runs
        ORDER BY created_at DESC
        LIMIT 50
      `;
      return res.status(200).json({ ok: true, items: rows });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const title = String(body.title || 'Backtest XAUUSD H4').slice(0, 120);
      const dateRange = String(body.dateRange || '-').slice(0, 40);
      const totalTrades = Number(body.totalTrades || 0);
      const winRate = Number(body.winRate || 0);
      const netPips = Number(body.netPips || 0);
      const notes = String(body.notes || '').slice(0, 1000);
      const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

      const inserted = await sql`
        INSERT INTO backtest_runs (title, date_range, total_trades, win_rate, net_pips, notes, payload)
        VALUES (${title}, ${dateRange}, ${totalTrades}, ${winRate}, ${netPips}, ${notes}, ${JSON.stringify(payload)}::jsonb)
        RETURNING id, title, date_range, total_trades, win_rate, net_pips, notes, created_at
      `;
      return res.status(201).json({ ok: true, item: inserted[0] });
    }

    if (req.method === 'DELETE') {
      const id = Number(req.query?.id || 0);
      if (!id) return res.status(400).json({ ok: false, error: 'Parameter id wajib diisi' });
      await sql`DELETE FROM backtest_runs WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
