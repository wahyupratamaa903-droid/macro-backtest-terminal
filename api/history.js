
import { XAU_H4_2010_2019 } from './_lib/xau-archive-2010-2019.js';

function __parseHistSec(val, fallback) {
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

function __getHistRangeBounds(req) {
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
  const startSec = q.startYear ? Math.floor(Date.parse(`${q.startYear}-01-01T00:00:00Z`) / 1000) : __parseHistSec(sRaw, 1262304000);
  const endSec = q.endYear ? Math.floor(Date.parse(`${q.endYear}-12-31T23:59:59Z`) / 1000) : (__parseHistSec(eRaw, 1893456000) + 86399);
  return { startSec, endSec };
}

function __formatHistCandle(r, sample) {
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

function __candleSecOf(item) {
  if (Array.isArray(item)) return __parseHistSec(item[0], 0);
  if (item && typeof item === 'object') return __parseHistSec(item.time ?? item.timestamp ?? item.t, 0);
  return 0;
}

function __mergeArchiveIntoHistoryResponse(payload, req) {
  const { startSec, endSec } = __getHistRangeBounds(req);
  // Rentang >= 18 Des 2019 tidak perlu digabung arsip 2010-2019
  if (startSec >= 1576627200) return payload;

  const mergeArr = (liveArr) => {
    const list = Array.isArray(liveArr) ? liveArr : [];
    const sample = list.length > 0 ? list[0] : { time: 1704067200, open: 1000, high: 1000, low: 1000, close: 1000 };
    const map = new Map();
    for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
      const r = XAU_H4_2010_2019[i];
      const t = Number(r[0]);
      if (t >= startSec && t <= endSec) {
        map.set(t, __formatHistCandle(r, sample));
      }
    }
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const t = __candleSecOf(c);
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

import { fetchForexFactoryEvents } from './_lib/forexfactory-archive.js';
import { fetchFxStreetYear } from './_lib/fxstreet.js';
import { fetchTradingViewYear } from './_lib/tradingview.js';

export default async function handler(req, res) {
  if (res && typeof res.json === 'function' && !res.__hist2010Wrapped) {
    const __origJson = res.json.bind(res);
    res.__hist2010Wrapped = true;
    res.json = (body) => __origJson(__mergeArchiveIntoHistoryResponse(body, req));
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');

  const startYear = Math.max(2008, parseInt(req.query.startYear || '2015', 10));
  const endYear = Math.min(2030, parseInt(req.query.endYear || '2020', 10));
  const indicator = (req.query.indicator || 'ALL').toString().toUpperCase();

  try {
    const years = [];
    for (let y = startYear; y <= endYear; y++) years.push(y);

    // Tarik 3 sumber secara paralel:
    // 1. Forex Factory Archive & Weekly Feed (Akurasi 100% angka & revisi hari-H)
    // 2. FXStreet Institutional Calendar (Melengkapi Mei 2025 - 2026+ & FOMC Forecast)
    // 3. TradingView Economic Calendar (Cadangan)
    const [ffSettled, fxsSettled, tvSettled] = await Promise.allSettled([
      fetchForexFactoryEvents(startYear, endYear),
      Promise.allSettled(years.map(y => fetchFxStreetYear(y))),
      Promise.allSettled(years.map(y => fetchTradingViewYear(y)))
    ]);

    const ffEvents = ffSettled.status === 'fulfilled' ? ffSettled.value : [];
    const fxsEvents = fxsSettled.status === 'fulfilled'
      ? fxsSettled.value.filter(r => r.status === 'fulfilled').flatMap(r => r.value)
      : [];
    const tvEvents = tvSettled.status === 'fulfilled'
      ? tvSettled.value.filter(r => r.status === 'fulfilled').flatMap(r => r.value)
      : [];

    // Urutan prioritas: Forex Factory -> FXStreet -> TradingView
    const combined = [...ffEvents, ...fxsEvents, ...tvEvents];
    if (combined.length === 0) {
      throw new Error('Tidak ada data yang berhasil ditarik dari seluruh sumber kalender');
    }

    const coreSet = new Set(['NFP', 'CPI', 'BUNGA']);
    let filtered = combined.filter(ev => {
      if (indicator === 'ALL') return coreSet.has(ev.code);
      return ev.code === indicator;
    });

    // Deduplikasi per (Tahun + Bulan + Kode Berita) -> Forex Factory selalu menang jika tersedia
    const seen = new Set();
    filtered = filtered.filter(ev => {
      const key = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}_${ev.code}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    filtered.sort((a, b) => {
      if (a.year !== b.year) return a.year - b.year;
      if (a.monthIndex !== b.monthIndex) return a.monthIndex - b.monthIndex;
      if (a.day !== b.day) return a.day - b.day;
      return (a.timeWIB || '').localeCompare(b.timeWIB || '');
    });

    const usedSource = ffEvents.length > 0
      ? 'Forex Factory Verified Archive + FXStreet Institutional Calendar'
      : fxsEvents.length > 0
        ? 'FXStreet Institutional Calendar (+ TradingView Backup)'
        : 'TradingView Economic Calendar API';

    return res.status(200).json({
      ok: true,
      source: usedSource,
      timezone: 'Asia/Jakarta (WIB / UTC+7)',
      startYear,
      endYear,
      indicator,
      count: filtered.length,
      events: filtered
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
