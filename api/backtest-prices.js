
import { XAU_H4_2010_2019 } from './_lib/xau-archive-2010-2019.js';

function __parseBoundSec(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
  }
  const s = String(val).trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ms = Date.parse(s.includes('T') ? s : `${s}T00:00:00Z`);
  return Number.isNaN(ms) ? fallback : Math.floor(ms / 1000);
}

function __extractQueryBounds(req) {
  const q = (req && req.query) ? req.query : {};
  let sRaw = q.start ?? q.from ?? q.startDate ?? q.start_date ?? q.startSec ?? q.startTs ?? q.startMs;
  let eRaw = q.end ?? q.to ?? q.endDate ?? q.end_date ?? q.endSec ?? q.endTs ?? q.endMs;
  if ((!sRaw || !eRaw) && req && typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const sp = new URL(req.url, 'http://localhost').searchParams;
      sRaw = sRaw ?? sp.get('start') ?? sp.get('from') ?? sp.get('startDate');
      eRaw = eRaw ?? sp.get('end') ?? sp.get('to') ?? sp.get('endDate');
    } catch (_) {}
  }
  const startSec = __parseBoundSec(sRaw, 1262304000);
  const endSec = __parseBoundSec(eRaw, 1893456000) + 86399;
  return { startSec, endSec };
}

function __formatArchiveRow(r, sample) {
  const tSec = Number(r[0]);
  if (Array.isArray(sample)) return [tSec, r[1], r[2], r[3], r[4]];
  if (sample && typeof sample === 'object') {
    const useMs = typeof sample.time === 'number' && sample.time > 1e11;
    const tVal = useMs ? tSec * 1000 : tSec;
    if ('o' in sample && 'c' in sample) {
      return { ...sample, time: tVal, o: r[1], h: r[2], l: r[3], c: r[4] };
    }
    if ('timestamp' in sample && !('time' in sample)) {
      return { ...sample, timestamp: tVal, open: r[1], high: r[2], low: r[3], close: r[4] };
    }
    return { ...sample, time: tVal, open: r[1], high: r[2], low: r[3], close: r[4] };
  }
  return { time: tSec, open: r[1], high: r[2], low: r[3], close: r[4] };
}

function __rowSec(item) {
  if (Array.isArray(item)) return __parseBoundSec(item[0], 0);
  if (item && typeof item === 'object') {
    return __parseBoundSec(item.time ?? item.timestamp ?? item.t, 0);
  }
  return 0;
}

function __merge2010To2019IntoPayload(payload, req) {
  const { startSec, endSec } = __extractQueryBounds(req);
  if (startSec >= 1576627200) return payload;

  const mergeList = (liveArr) => {
    const list = Array.isArray(liveArr) ? liveArr : [];
    const sample = list.length > 0 ? list[0] : { time: 1704067200, open: 1000, high: 1000, low: 1000, close: 1000 };
    const bySec = new Map();
    for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
      const r = XAU_H4_2010_2019[i];
      const t = Number(r[0]);
      if (t >= startSec && t <= endSec) {
        bySec.set(t, __formatArchiveRow(r, sample));
      }
    }
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const t = __rowSec(c);
      if (t >= startSec && t <= endSec) {
        bySec.set(t, c);
      }
    }
    return Array.from(bySec.entries()).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  };

  if (Array.isArray(payload)) return mergeList(payload);
  if (payload && typeof payload === 'object') {
    const out = { ...payload };
    const preferredKeys = ['candles', 'prices', 'bars', 'ohlc', 'data', 'rows', 'series'];
    let targetKey = preferredKeys.find((k) => Array.isArray(out[k]));
    if (!targetKey) {
      targetKey = Object.keys(out).find((k) => Array.isArray(out[k]));
    }
    if (targetKey) {
      out[targetKey] = mergeList(out[targetKey]);
      if ('count' in out) out.count = out[targetKey].length;
      if ('total' in out) out.total = out[targetKey].length;
      if ('ok' in out && out[targetKey].length > 0) out.ok = true;
      if ('error' in out && out[targetKey].length > 0) delete out.error;
    }
    return out;
  }
  return payload;
}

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


export default async function handler(req, res) {
  if (res && typeof res.json === 'function' && !res.__xau2010Wrapped) {
    const __origJson = res.json.bind(res);
    res.__xau2010Wrapped = true;
    res.json = (body) => __origJson(__merge2010To2019IntoPayload(body, req));
  }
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
