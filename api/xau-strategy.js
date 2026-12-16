import { applyAutoBreakEvenToSimulation } from './_lib/strategy-engine.js';
import { XAU_H4_2010_2019 } from './_lib/xau-archive-2010-2019.js';

function __fmtWibStr(openSec) {
  const d = new Date((Number(openSec) + 7 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`;
}

function __ensureStratCandles2010(rawResult, startYear, endYear) {
  const sYr = Math.max(2010, Number(startYear) || 2010);
  const eYr = Math.min(2026, Number(endYear) || 2026);
  const minSec = Math.floor(Date.UTC(sYr - 1, 10, 1) / 1000);
  const maxSec = Math.floor(Date.UTC(eYr, 11, 31, 23, 59, 59) / 1000);

  const list = Array.isArray(rawResult)
    ? rawResult
    : (rawResult && Array.isArray(rawResult.candles) ? rawResult.candles : []);

  const byOpenSec = new Map();

  for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
    const r = XAU_H4_2010_2019[i];
    const openSec = Number(r[0]);
    if (openSec >= minSec && openSec <= maxSec) {
      const openMs = openSec * 1000;
      const closeSec = openSec + 4 * 3600;
      byOpenSec.set(openSec, {
        openTime: openMs,
        closeTime: closeSec * 1000,
        timeWibSec: openSec + 7 * 3600,
        openWIB: __fmtWibStr(openSec),
        closeWIB: __fmtWibStr(closeSec),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        timeframe: 'H4',
        feed: 'Static XAUUSD H4 Archive (2010-2019)',
        time: openSec
      });
    }
  }

  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    const openSec = c.openTime
      ? Math.floor(Number(c.openTime) / 1000)
      : (c.timeWibSec ? Number(c.timeWibSec) - 7 * 3600 : Number(c.time || 0));
    if (openSec >= minSec && openSec <= maxSec) {
      byOpenSec.set(openSec, Object.assign({}, c, {
        openTime: c.openTime || openSec * 1000,
        closeTime: c.closeTime || (openSec + 4 * 3600) * 1000,
        timeWibSec: c.timeWibSec || (openSec + 7 * 3600),
        time: openSec
      }));
    }
  }

  return Array.from(byOpenSec.values()).sort((a, b) => a.openTime - b.openTime);
}


function __parseOhlcSec(val, fallback) {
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

function __extractOhlcBounds(req) {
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
  const startSec = (q.startYear && /^\d{4}$/.test(String(q.startYear).trim()))
    ? Math.floor(Date.parse(`${String(q.startYear).trim()}-01-01T00:00:00Z`) / 1000)
    : __parseOhlcSec(sRaw, 1256947200);
  const endSec = (q.endYear && /^\d{4}$/.test(String(q.endYear).trim()))
    ? Math.floor(Date.parse(`${String(q.endYear).trim()}-12-31T23:59:59Z`) / 1000)
    : (__parseOhlcSec(eRaw, 1893456000) + 86399);
  return { startSec, endSec };
}

function __shapeArchiveBar(r, sample) {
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

function __barTimeSec(item) {
  if (Array.isArray(item)) return __parseOhlcSec(item[0], 0);
  if (item && typeof item === 'object') return __parseOhlcSec(item.time ?? item.timestamp ?? item.t, 0);
  return 0;
}

function __mergeArchiveIntoOhlcPayload(payload, req) {
  const { startSec, endSec } = __extractOhlcBounds(req);
  if (startSec >= 1576627200) return payload;

  const mergeList = (liveArr) => {
    const list = Array.isArray(liveArr) ? liveArr : [];
    const sample = list.length > 0 ? list[0] : { time: 1704067200, open: 1000, high: 1000, low: 1000, close: 1000 };
    const map = new Map();
    for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
      const r = XAU_H4_2010_2019[i];
      const t = Number(r[0]);
      if (t >= (startSec - 45 * 86400) && t <= endSec) {
        map.set(t, __shapeArchiveBar(r, sample));
      }
    }
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const t = __barTimeSec(c);
      if (t >= (startSec - 45 * 86400) && t <= endSec) {
        map.set(t, c);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  };

  if (Array.isArray(payload)) return mergeList(payload);
  if (payload && typeof payload === 'object') {
    const out = Object.assign({}, payload);
    const preferred = ['candles', 'ohlc', 'prices', 'bars', 'data', 'rows', 'series'];
    let targetKey = preferred.find((k) => Array.isArray(out[k]));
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

import { fetchForexFactoryEvents } from './_lib/forexfactory-archive.js';
import { fetchFxStreetYear } from './_lib/fxstreet.js';
import { fetchTradingViewYear } from './_lib/tradingview.js';
import { applyMonthlyStrategyRules } from './_lib/strategy-engine.js';
import { fetchXauCandles } from './_lib/xau-ohlc.js';

function parseEventUtcMs(ev) {
  const datePart = ev.dateISO || `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}-${String(ev.day).padStart(2, '0')}`;
  const timePart = (ev.timeWIB || '19:30').slice(0, 5);
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d, (hh || 0) - 7, mm || 0, 0);
}

function simulateTwoStepPullbackTrade(event, candles, { tpPips, slPips, pipSize, maxWaitCandles }) {
  const newsUtcMs = parseEventUtcMs(event);
  if (!newsUtcMs || candles.length === 0) {
    return {
      ...event,
      newsCandleTimeSec: null,
      impulseCloseWIB: '-',
      entryCandleTimeSec: null,
      exitCandleTimeSec: null,
      tradeStatus: 'NO_PRICE_DATA',
      pullbackCloseWIB: '-',
      entryPrice: null,
      tpPrice: null,
      slPrice: null,
      exitWIB: '-',
      outcome: 'NO_DATA',
      pipsResult: 0
    };
  }

  const newsCandleIdx = candles.findIndex(c => c.closeTime > newsUtcMs);
  if (newsCandleIdx === -1) {
    return {
      ...event,
      newsCandleTimeSec: null,
      impulseCloseWIB: '-',
      entryCandleTimeSec: null,
      exitCandleTimeSec: null,
      tradeStatus: 'NO_FUTURE_CANDLE',
      pullbackCloseWIB: '-',
      entryPrice: null,
      tpPrice: null,
      slPrice: null,
      exitWIB: '-',
      outcome: 'NO_DATA',
      pipsResult: 0
    };
  }

  const newsCandle = candles[newsCandleIdx];
  const searchLimit = Math.min(candles.length, newsCandleIdx + 1 + maxWaitCandles);

  // TAHAP 1: Tunggu penutupan candle H4 searah tren news (Bullish/Hijau untuk BUY, Bearish/Merah untuk SELL)
  let impulseCandleIdx = -1;
  for (let i = newsCandleIdx; i < searchLimit; i++) {
    const c = candles[i];
    if (event.effectiveBias === 'BUY' && c.close > c.open) {
      impulseCandleIdx = i;
      break;
    }
    if (event.effectiveBias === 'SELL' && c.close < c.open) {
      impulseCandleIdx = i;
      break;
    }
  }

  if (impulseCandleIdx === -1) {
    return {
      ...event,
      newsCandleTimeSec: newsCandle.timeWibSec,
      impulseCloseWIB: '-',
      entryCandleTimeSec: null,
      exitCandleTimeSec: null,
      tradeStatus: 'NO_IMPULSE_CONFIRM',
      pullbackCloseWIB: '-',
      entryPrice: null,
      tpPrice: null,
      slPrice: null,
      exitWIB: '-',
      outcome: 'SKIPPED',
      pipsResult: 0
    };
  }

  // TAHAP 2: Tunggu 1 candle H4 pullback (berlawanan arah) tutup penuh
  let entryCandleIdx = -1;
  const pullbackLimit = Math.min(candles.length, impulseCandleIdx + 1 + maxWaitCandles);

  for (let j = impulseCandleIdx + 1; j < pullbackLimit; j++) {
    const c = candles[j];
    if (event.effectiveBias === 'BUY' && c.close < c.open) {
      entryCandleIdx = j;
      break;
    }
    if (event.effectiveBias === 'SELL' && c.close > c.open) {
      entryCandleIdx = j;
      break;
    }
  }

  if (entryCandleIdx === -1) {
    return {
      ...event,
      newsCandleTimeSec: newsCandle.timeWibSec,
      impulseCloseWIB: candles[impulseCandleIdx].closeWIB,
      entryCandleTimeSec: null,
      exitCandleTimeSec: null,
      tradeStatus: 'NO_PULLBACK_CLOSE',
      pullbackCloseWIB: '-',
      entryPrice: null,
      tpPrice: null,
      slPrice: null,
      exitWIB: '-',
      outcome: 'SKIPPED',
      pipsResult: 0
    };
  }

  const impulseCandle = candles[impulseCandleIdx];
  const entryCandle = candles[entryCandleIdx];
  const entryPrice = Number(entryCandle.close.toFixed(2));
  const tpDistance = tpPips * pipSize;
  const slDistance = slPips * pipSize;

  const tpPrice = event.effectiveBias === 'BUY'
    ? Number((entryPrice + tpDistance).toFixed(2))
    : Number((entryPrice - tpDistance).toFixed(2));

  const slPrice = event.effectiveBias === 'BUY'
    ? Number((entryPrice - slDistance).toFixed(2))
    : Number((entryPrice + slDistance).toFixed(2));

  let outcome = 'OPEN';
  let pipsResult = 0;
  let exitWIB = 'Masih Berjalan';
  let exitCandleTimeSec = candles[Math.min(candles.length - 1, entryCandleIdx + 15)].timeWibSec;

  for (let k = entryCandleIdx + 1; k < candles.length; k++) {
    const bar = candles[k];
    if (event.effectiveBias === 'BUY') {
      if (bar.low <= slPrice) {
        outcome = 'LOSS';
        pipsResult = -slPips;
        exitWIB = bar.closeWIB;
        exitCandleTimeSec = bar.timeWibSec;
        break;
      }
      if (bar.high >= tpPrice) {
        outcome = 'WIN';
        pipsResult = tpPips;
        exitWIB = bar.closeWIB;
        exitCandleTimeSec = bar.timeWibSec;
        break;
      }
    } else {
      if (bar.high >= slPrice) {
        outcome = 'LOSS';
        pipsResult = -slPips;
        exitWIB = bar.closeWIB;
        exitCandleTimeSec = bar.timeWibSec;
        break;
      }
      if (bar.low <= tpPrice) {
        outcome = 'WIN';
        pipsResult = tpPips;
        exitWIB = bar.closeWIB;
        exitCandleTimeSec = bar.timeWibSec;
        break;
      }
    }
  }

  return {
    ...event,
    newsCandleTimeSec: newsCandle.timeWibSec,
    newsCandleSessionWIB: newsCandle.openWIB,
    impulseCloseWIB: impulseCandle.closeWIB,
    entryCandleTimeSec: entryCandle.timeWibSec,
    exitCandleTimeSec,
    tradeStatus: 'EXECUTED',
    candleTF: 'H4',
    pullbackCloseWIB: entryCandle.closeWIB,
    entryPrice,
    tpPrice,
    slPrice,
    exitWIB,
    outcome,
    pipsResult
  };
}

export default async function handler(req, res) {
  if (res && typeof res.json === 'function' && !res.__autoBeHooked) {
    const __prevJson = res.json.bind(res);
    res.__autoBeHooked = true;
    res.json = (payload) => {
      const q = (req && req.query) ? req.query : {};
      const autoBeFlag = q.autoBe !== '0' && q.autoBe !== 'false';
      const enriched = applyAutoBreakEvenToSimulation(payload, null, {
        autoBe: autoBeFlag,
        slPips: Number(q.slPips || 200),
        tpPips: Number(q.tpPips || 400)
      });
      return __prevJson(enriched);
    };
  }
  if (res && typeof res.json === 'function' && !res.__ohlc2010Wrapped) {
    const __origJson = res.json.bind(res);
    res.__ohlc2010Wrapped = true;
    res.json = (body) => __origJson(__mergeArchiveIntoOhlcPayload(body, req));
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');

  const startYear = Math.max(2010, parseInt(req.query.startYear || '2020', 10));
  const endYear = Math.min(2026, parseInt(req.query.endYear || '2026', 10));
  const indicatorFilter = (req.query.indicator || 'ALL').toString().toUpperCase();
  const compareMode = (req.query.compareMode || 'PREVIOUS').toString().toUpperCase() === 'FORECAST' ? 'FORECAST' : 'PREVIOUS';
  const tpPips = Math.max(50, parseInt(req.query.tpPips || '400', 10));
  const slPips = Math.max(25, parseInt(req.query.slPips || '200', 10));
  const maxWaitCandles = Math.max(2, Math.min(36, parseInt(req.query.maxWait || '18', 10)));
  const initialPrevTrend = (req.query.initialTrend || 'BUY').toString().toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  const pipSize = 0.1;

  try {
    const years = [];
    const fetchStart = Math.max(2010, startYear - 1);
    for (let y = fetchStart; y <= endYear; y++) years.push(y);

    const [ffSettled, fxsSettled, tvSettled, candles] = await Promise.all([
      fetchForexFactoryEvents(fetchStart, endYear),
      Promise.allSettled(years.map(y => fetchFxStreetYear(y))),
      Promise.allSettled(years.map(y => fetchTradingViewYear(y))),
      fetchXauCandles(startYear, endYear).then((c) => __ensureStratCandles2010(c, startYear, endYear))
    ]);

    const fxsEvents = fxsSettled.filter(r => r.status === 'fulfilled').flatMap(r => r.value);
    const tvEvents = tvSettled.filter(r => r.status === 'fulfilled').flatMap(r => r.value);

    const ffEvents = Array.isArray(ffSettled) ? ffSettled : [];
    const combined = [...ffEvents, ...fxsEvents, ...tvEvents];
    const coreSet = new Set(['NFP', 'CPI', 'BUNGA']);
    const seen = new Set();

    const coreEvents = combined
      .filter(ev => coreSet.has(ev.code))
      .filter(ev => {
        const key = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}_${ev.code}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => {
        if (a.year !== b.year) return a.year - b.year;
        if (a.monthIndex !== b.monthIndex) return a.monthIndex - b.monthIndex;
        if (a.day !== b.day) return a.day - b.day;
        return (a.timeWIB || '').localeCompare(b.timeWIB || '');
      });

    const ruledEvents = applyMonthlyStrategyRules(coreEvents, initialPrevTrend, compareMode);

    const targetEvents = ruledEvents.filter(ev => {
      if (ev.year < startYear || ev.year > endYear) return false;
      if (indicatorFilter !== 'ALL' && ev.code !== indicatorFilter) return false;
      return true;
    });

    const trades = targetEvents.map(ev =>
      simulateTwoStepPullbackTrade(ev, candles, { tpPips, slPips, pipSize, maxWaitCandles })
    );

    const closedTrades = trades.filter(t => t.outcome === 'WIN' || t.outcome === 'LOSS');
    const wins = closedTrades.filter(t => t.outcome === 'WIN').length;
    const losses = closedTrades.filter(t => t.outcome === 'LOSS').length;
    const netPips = closedTrades.reduce((acc, t) => acc + t.pipsResult, 0);
    const winRate = closedTrades.length > 0 ? Number(((wins / closedTrades.length) * 100).toFixed(1)) : 0;
    const overrideCount = trades.filter(t => t.ruleApplied === 'OVERRIDE_2_OF_3').length;
    const fallbackCount = trades.filter(t => t.ruleApplied.includes('FALLBACK_PREV_MONTH')).length;
    const activeFeed = candles.length > 0 ? candles[candles.length - 1].feed : 'Tidak tersedia';

    const chartCandles = candles.map(c => ({
      time: c.timeWibSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close
    }));

    return res.status(200).json({
      ok: true,
      timezone: 'Asia/Jakarta (WIB / UTC+7)',
      activeFeed,
      totalH4Candles: candles.length,
      summary: {
        totalSignals: trades.length,
        executedTrades: closedTrades.length,
        wins,
        losses,
        winRate,
        netPips,
        overrideCount,
        fallbackCount
      },
      chartCandles,
      trades
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
