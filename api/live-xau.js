
import { XAU_H4_2010_2019 } from './_lib/xau-archive-2010-2019.js';

function __parseLiveSec(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
  }
  const s = String(val).trim();
  if (/^\d{4}$/.test(s)) return Math.floor(Date.parse(`${s}-01-01T00:00:00Z`) / 1000);
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ms = Date.parse(s.includes('T') ? s : `${s}T00:00:00Z`);
  return Number.isNaN(ms) ? fallback : Math.floor(ms / 1000);
}

function __getLiveBounds(req) {
  const q = (req && req.query) ? Object.assign({}, req.query) : {};
  if (req && typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const sp = new URL(req.url, 'http://localhost').searchParams;
      for (const [k, v] of sp.entries()) {
        if (!(k in q)) q[k] = v;
      }
    } catch (_) {}
  }
  const sRaw = q.start ?? q.from ?? q.startDate ?? q.start_date ?? q.startSec ?? q.startTs ?? q.startMs;
  const eRaw = q.end ?? q.to ?? q.endDate ?? q.end_date ?? q.endSec ?? q.endTs ?? q.endMs;
  const startSec = q.startYear ? Math.floor(Date.parse(`${q.startYear}-01-01T00:00:00Z`) / 1000) : __parseLiveSec(sRaw, 1262304000);
  const endSec = q.endYear ? Math.floor(Date.parse(`${q.endYear}-12-31T23:59:59Z`) / 1000) : (__parseLiveSec(eRaw, 1893456000) + 86399);
  return { startSec, endSec };
}

function __formatLiveCandle(r, sample) {
  const tSec = Number(r[0]);
  if (Array.isArray(sample)) return [tSec, r[1], r[2], r[3], r[4]];
  if (sample && typeof sample === 'object') {
    const useMs = typeof sample.time === 'number' && sample.time > 1e11;
    const tVal = useMs ? tSec * 1000 : tSec;
    if ('o' in sample && 'c' in sample) {
      return Object.assign({}, sample, { time: tVal, o: r[1], h: r[2], l: r[3], c: r[4] });
    }
    if ('timestamp' in sample && !('time' in sample)) {
      return Object.assign({}, sample, { timestamp: tVal, open: r[1], high: r[2], low: r[3], close: r[4] });
    }
    return Object.assign({}, sample, { time: tVal, open: r[1], high: r[2], low: r[3], close: r[4] });
  }
  return { time: tSec, open: r[1], high: r[2], low: r[3], close: r[4] };
}

function __liveCandleSec(item) {
  if (Array.isArray(item)) return __parseLiveSec(item[0], 0);
  if (item && typeof item === 'object') return __parseLiveSec(item.time ?? item.timestamp ?? item.t, 0);
  return 0;
}

function __mergeArchiveIntoLiveXau(payload, req) {
  const { startSec, endSec } = __getLiveBounds(req);
  if (startSec >= 1576627200) return payload;

  const mergeArr = (liveArr) => {
    const list = Array.isArray(liveArr) ? liveArr : [];
    const sample = list.length > 0 ? list[0] : { time: 1704067200, open: 1000, high: 1000, low: 1000, close: 1000 };
    const map = new Map();
    for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
      const r = XAU_H4_2010_2019[i];
      const t = Number(r[0]);
      if (t >= startSec && t <= endSec) {
        map.set(t, __formatLiveCandle(r, sample));
      }
    }
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const t = __liveCandleSec(c);
      if (t >= startSec && t <= endSec) {
        map.set(t, c);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  };

  if (Array.isArray(payload)) return mergeArr(payload);
  if (payload && typeof payload === 'object') {
    const out = Object.assign({}, payload);
    const keys = ['candles', 'prices', 'bars', 'ohlc', 'data', 'rows', 'series'];
    let targetKey = keys.find((k) => Array.isArray(out[k]));
    if (!targetKey) targetKey = Object.keys(out).find((k) => Array.isArray(out[k]));
    if (targetKey) {
      out[targetKey] = mergeArr(out[targetKey]);
      if ('count' in out) out.count = out[targetKey].length;
      if ('total' in out) out.total = out[targetKey].length;
      if ('ok' in out && out[targetKey].length > 0) out.ok = true;
      if ('error' in out && out[targetKey].length > 0) delete out.error;
    }
    return out;
  }
  return payload;
}

async function fetchWithTimeout(url, ms = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (MacroBacktestTerminal/2.0)' }
    });
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (res && typeof res.json === 'function' && !res.__live2010Wrapped) {
    const __origJson = res.json.bind(res);
    res.__live2010Wrapped = true;
    res.json = (body) => __origJson(__mergeArchiveIntoLiveXau(body, req));
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const sources = [
    async () => {
      const r = await fetchWithTimeout('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD', 3200);
      if (!r.ok) return null;
      const j = await r.json();
      const tier = j?.[0]?.spreadProfilePrices?.[0];
      const bid = Number(tier?.bid);
      const ask = Number(tier?.ask);
      const mid = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : (bid || ask);
      return Number.isFinite(mid) && mid > 500
        ? { price: mid, bid, ask, source: 'Swissquote Spot XAU/USD' }
        : null;
    },
    async () => {
      const r = await fetchWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/XAUUSD=X?interval=1m&range=1d', 3200);
      if (!r.ok) return null;
      const j = await r.json();
      const price = Number(j?.chart?.result?.[0]?.meta?.regularMarketPrice);
      return Number.isFinite(price) && price > 500
        ? { price, source: 'Yahoo Spot XAUUSD=X' }
        : null;
    },
    async () => {
      const r = await fetchWithTimeout('https://data-asg.goldprice.org/dbXRates/USD', 3200);
      if (!r.ok) return null;
      const j = await r.json();
      const price = Number(j?.items?.[0]?.xauPrice);
      return Number.isFinite(price) && price > 500
        ? { price, source: 'GoldPrice Spot XAU/USD' }
        : null;
    }
  ];

  for (const fn of sources) {
    try {
      const out = await fn();
      if (out) {
        const mid = Number(out.price.toFixed(2));
        const bid = out.bid ? Number(out.bid.toFixed(2)) : Number((mid - 0.15).toFixed(2));
        const ask = out.ask ? Number(out.ask.toFixed(2)) : Number((mid + 0.15).toFixed(2));
        return res.status(200).json({
          ok: true,
          symbol: 'XAUUSD',
          price: mid,
          bid,
          ask,
          spreadPips: Number(((ask - bid) / 0.1).toFixed(1)),
          source: out.source,
          timestamp: Date.now()
        });
      }
    } catch (_) {}
  }

  return res.status(502).json({ ok: false, error: 'Feed harga live sementara tidak tersedia' });
}
