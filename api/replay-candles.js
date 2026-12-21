import { resolveInstrument } from './_lib/backtest-engine-v2.js';
import { fetchMarketCandlesV2, TF_FETCH_META } from './_lib/market-ohlc-v2.js';

const DAY_MS = 86400 * 1000;

function parseIsoStart(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(String(str).trim())) return null;
  const [y, m, d] = String(str).trim().split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, 0, 0);
}

function parseIsoEnd(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(String(str).trim())) return null;
  const [y, m, d] = String(str).trim().split('-').map(Number);
  return Date.UTC(y, m - 1, d, 23, 59, 59);
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });
  }

  try {
    const q = req.query || {};
    const inst = resolveInstrument(q.instrument || q.pair || 'XAUUSD');
    const tfCode = String(q.timeframe || q.tf || 'H4').toUpperCase().trim() === 'H4' ? 'H4' : 'H4';
    const meta = TF_FETCH_META[tfCode] || TF_FETCH_META.H4;

    const rawStart = parseIsoStart(q.startDate);
    const rawEnd = parseIsoEnd(q.endDate);
    if (rawStart === null || rawEnd === null || rawStart >= rawEnd) {
      return res.status(400).json({ ok: false, error: 'Format startDate/endDate tidak valid (YYYY-MM-DD).' });
    }

    const nowMs = Date.now();
    const minStartMs = Date.UTC(2007, 0, 1);
    const endMs = Math.min(nowMs, rawEnd);
    const reqWarmupDays = Math.min(120, Math.max(0, Number(q.warmupDays ?? meta.warmupDays ?? 45) || 45));
    let startMs = Math.max(minStartMs, rawStart - reqWarmupDays * DAY_MS);

    if (startMs >= endMs) {
      return res.status(400).json({ ok: false, error: 'Rentang tanggal berada di masa depan.' });
    }

    const maxSpanMs = (meta.maxDays - 5) * DAY_MS;
    if (endMs - startMs > maxSpanMs) {
      startMs = Math.max(minStartMs, rawStart);
    }
    if (endMs - startMs > maxSpanMs) {
      return res.status(400).json({
        ok: false,
        error: `Rentang tanggal terlalu panjang (maks ${meta.maxDays} hari). Persempit periode.`
      });
    }

    const data = await fetchMarketCandlesV2({
      instrument: inst.code,
      timeframe: tfCode,
      startMs,
      endMs,
      concurrency: 6
    });

    const isNearToday = endMs >= nowMs - 2 * DAY_MS;
    res.setHeader(
      'Cache-Control',
      isNearToday
        ? 'public, s-maxage=300, stale-while-revalidate=600'
        : 'public, s-maxage=86400, stale-while-revalidate=604800'
    );

    return res.status(200).json({
      ok: true,
      instrument: data.instrument,
      timeframe: data.timeframe,
      pipSize: data.pipSize,
      decimals: data.decimals,
      feed: data.feed,
      barCount: data.barCount,
      actualStartISO: data.actualStartISO,
      actualEndISO: data.actualEndISO,
      warnings: data.warnings,
      candles: data.candles
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Gagal mengambil data candle historis.'
    });
  }
}
