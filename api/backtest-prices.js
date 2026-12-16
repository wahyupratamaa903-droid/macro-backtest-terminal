import { XAU_H4_2010_2019 } from './_lib/xau-archive-2010-2019.js';
const SYMBOL_MAP = {
  'XAU/USD': { yahoo: 'GC=F', pipSize: 0.1, decimals: 2 },
  'XAG/USD': { yahoo: 'SI=F', pipSize: 0.01, decimals: 3 },
  'EUR/USD': { yahoo: 'EURUSD=X', pipSize: 0.0001, decimals: 4 },
  'GBP/USD': { yahoo: 'GBPUSD=X', pipSize: 0.0001, decimals: 4 },
  'USD/JPY': { yahoo: 'USDJPY=X', pipSize: 0.01, decimals: 2 },
  'AUD/USD': { yahoo: 'AUDUSD=X', pipSize: 0.0001, decimals: 4 },
  'USD/CAD': { yahoo: 'USDCAD=X', pipSize: 0.0001, decimals: 4 },
  'USD/CHF': { yahoo: 'USDCHF=X', pipSize: 0.0001, decimals: 4 },
  'DXY':     { yahoo: 'DX-Y.NYB', pipSize: 0.01, decimals: 2 },
  'BTC/USD': { yahoo: 'BTC-USD', pipSize: 1, decimals: 0 },
  'US500':   { yahoo: '^GSPC', pipSize: 0.1, decimals: 1 }
};

function resolveSymbol(pair) {
  const clean = (pair || 'XAU/USD').trim().toUpperCase();
  if (SYMBOL_MAP[clean]) return SYMBOL_MAP[clean];
  const noSlash = clean.replace('/', '');
  const isJpy = noSlash.endsWith('JPY');
  const isFx = /^[A-Z]{6}$/.test(noSlash) && !noSlash.startsWith('BTC');
  return {
    yahoo: isFx ? `${noSlash}=X` : clean,
    pipSize: isJpy ? 0.01 : isFx ? 0.0001 : 0.1,
    decimals: isJpy ? 2 : isFx ? 4 : 2
  };
}


function attachHistorical2010To2019(candles, startParam, endParam) {
  const list = Array.isArray(candles) ? candles : [];
  const parseSec = (v, fb) => {
    if (!v) return fb;
    if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 1000) : v;
    const ms = Date.parse(String(v).includes('T') ? String(v) : `${v}T00:00:00Z`);
    return Number.isNaN(ms) ? fb : Math.floor(ms / 1000);
  };
  const sSec = parseSec(startParam, 1262304000);
  const eSec = parseSec(endParam, 1893456000) + 86400;

  // Jika rentang yang diminta seluruhnya >= 2019-12-18 dan data live sudah ada, kembalikan langsung
  if (sSec >= 1576627200 && list.length > 0) return list;

  const isArrayRow = list.length > 0 && Array.isArray(list[0]);
  const map = new Map();

  for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
    const r = XAU_H4_2010_2019[i];
    const t = Number(r[0]);
    if (t >= sSec && t <= eSec) {
      map.set(t, isArrayRow ? r : { time: t, open: r[1], high: r[2], low: r[3], close: r[4] });
    }
  }
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const t = isArrayRow ? Number(c[0]) : Number(c.time ?? c.timestamp ?? 0);
    if (t >= sSec && t <= eSec) {
      map.set(t, c);
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=7200');

  const pair = (req.query.pair || 'XAU/USD').toString().toUpperCase();
  const startYear = Math.max(2005, parseInt(req.query.startYear || '2015', 10));
  const endYear = Math.min(2030, parseInt(req.query.endYear || '2026', 10));

  const meta = resolveSymbol(pair);
  const p1 = Math.floor(Date.UTC(startYear - 1, 11, 20) / 1000);
  const p2 = Math.floor(Date.UTC(endYear + 1, 0, 10) / 1000);

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(meta.yahoo)}?period1=${p1}&period2=${p2}&interval=1d`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (!response.ok) throw new Error(`Yahoo Finance HTTP ${response.status}`);

    const json = await response.json();
    const result = json?.chart?.result?.[0];
    if (!result) throw new Error(`Data historis untuk ${pair} (${meta.yahoo}) tidak ditemukan`);

    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const candlesByDate = {};

    for (let i = 0; i < timestamps.length; i++) {
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      if (o == null || c == null) continue;

      const iso = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      candlesByDate[iso] = {
        date: iso,
        o: Number(o.toFixed(meta.decimals + 1)),
        h: Number((h ?? c).toFixed(meta.decimals + 1)),
        l: Number((l ?? c).toFixed(meta.decimals + 1)),
        c: Number(c.toFixed(meta.decimals + 1))
      };
    }

    return res.status(200).json({
      ok: true,
      pair,
      yahooSymbol: meta.yahoo,
      pipSize: meta.pipSize,
      decimals: meta.decimals,
      source: `Yahoo Finance Daily OHLC (${meta.yahoo})`,
      totalDays: Object.keys(candlesByDate).length,
      candlesByDate
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
