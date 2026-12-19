import { fetchForexFactoryEvents } from './_lib/forexfactory-archive.js';
import { fetchTradingViewRangeV2 } from './_lib/macro-calendar-v2.js';
import { resolveInstrument, resolveTimeframe, runBacktestV2 } from './_lib/backtest-engine-v2.js';
import { fetchMarketCandlesV2, TF_FETCH_META, fetchM1WindowsV2 } from './_lib/market-ohlc-v2.js';

const DAY_MS = 86400 * 1000;

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).toLowerCase().trim();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function parseIsoDateStartMs(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(String(str).trim())) return null;
  const [y, m, d] = String(str).trim().split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, 0, 0);
}

function parseIsoDateEndMs(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(String(str).trim())) return null;
  const [y, m, d] = String(str).trim().split('-').map(Number);
  return Date.UTC(y, m - 1, d, 23, 59, 59);
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });
  }

  try {
    const body = req.method === 'POST'
      ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
      : {};
    const p = Object.assign({}, req.query || {}, body);

    const inst = resolveInstrument(p.instrument || p.pair || 'XAUUSD');
    const tf = resolveTimeframe(p.timeframe || p.tf || 'H4');
    const meta = TF_FETCH_META[tf.code] || TF_FETCH_META.H4;

    const currentYear = new Date().getUTCFullYear();
    const qStartMs = parseIsoDateStartMs(p.startDate);
    const qEndMs = parseIsoDateEndMs(p.endDate);

    let startYear, endYear, rangeStartMs, rangeEndMs;
    if (qStartMs !== null && qEndMs !== null) {
      rangeStartMs = qStartMs;
      rangeEndMs = qEndMs;
      startYear = new Date(rangeStartMs).getUTCFullYear();
      endYear = new Date(rangeEndMs).getUTCFullYear();
    } else {
      startYear = Math.max(2010, parseInt(p.startYear || '2020', 10));
      endYear = Math.min(currentYear + 1, parseInt(p.endYear || String(currentYear), 10));
      rangeStartMs = Date.UTC(startYear, 0, 1, 0, 0, 0);
      rangeEndMs = Date.UTC(endYear, 11, 31, 23, 59, 59);
    }

    if (rangeStartMs >= rangeEndMs) {
      return res.status(400).json({ ok: false, error: 'Tanggal mulai harus lebih awal dari tanggal selesai.' });
    }

    const spanDays = (rangeEndMs - rangeStartMs) / DAY_MS;
    if (spanDays > meta.maxDays) {
      return res.status(400).json({
        ok: false,
        error: `Rentang ${Math.ceil(spanDays)} hari melebihi batas ${meta.maxDays} hari untuk timeframe ${tf.code}.`,
        limits: Object.fromEntries(Object.entries(TF_FETCH_META).map(([k, v]) => [k, v.maxDays]))
      });
    }

    const remainingWarmup = Math.max(0, meta.maxDays - Math.ceil(spanDays) - 1);
    const fetchWarmupDays = Math.min(meta.warmupDays, Math.floor(remainingWarmup * 0.5));
    const fetchForwardDays = Math.min(30, remainingWarmup - fetchWarmupDays);

    const candleStartMs = rangeStartMs - fetchWarmupDays * DAY_MS;
    const candleEndMs = Math.min(Date.now(), rangeEndMs + fetchForwardDays * DAY_MS);

    const newsWarmupStartYear = Math.max(2008, startYear - 1);
    const [ffSettled, tvResult, priceData] = await Promise.all([
      fetchForexFactoryEvents(newsWarmupStartYear, endYear).catch(() => []),
      fetchTradingViewRangeV2(newsWarmupStartYear, endYear, { concurrency: 3, retries: 4 }),
      fetchMarketCandlesV2({
        instrument: inst.code,
        timeframe: tf.code,
        startMs: candleStartMs,
        endMs: candleEndMs
      })
    ]);

    const ffEvents = Array.isArray(ffSettled) ? ffSettled : [];
    const tvEvents = tvResult.events;
    const combinedEvents = [...ffEvents, ...tvEvents];
    const warnings = [...(priceData.warnings || [])];
    if (tvResult.failedWindows.length > 0) {
      const sample = tvResult.failedWindows.slice(0, 3).map((w) => (typeof w === 'string' ? w : JSON.stringify(w))).join(', ');
      warnings.push(`TradingView gagal memuat ${tvResult.failedWindows.length}/${tvResult.totalWindows} jendela kalender (${sample}).`);
    }

    const userConfig = {
      instrument: inst.code,
      timeframe: tf.code,
      compareMode: p.compareMode || 'PREVIOUS',
      initialBias: p.initialBias || p.initialTrend || 'BUY',
      fallbackOnFlat: p.fallbackOnFlat || 'PREV_BIAS',
      monthlyMajorityFilter: parseBool(p.monthlyMajorityFilter, false),
      catalystFilter: p.catalystFilter || p.indicator || 'ALL',
      slPips: p.slPips ? Number(p.slPips) : (inst.code === 'EURUSD' ? 25 : 250),
      tpPips: p.tpPips ? Number(p.tpPips) : (inst.code === 'EURUSD' ? 50 : 500),
      autoBe: parseBool(p.autoBe, true),
      beTriggerR: p.beTriggerR ? Number(p.beTriggerR) : 1,
      beOffsetPips: p.beOffsetPips ? Number(p.beOffsetPips) : 0,
      maxWaitBars: p.maxWaitBars !== undefined ? Number(p.maxWaitBars) : (p.maxWait !== undefined ? Number(p.maxWait) : 0),
      cancelOnNextNews: parseBool(p.cancelOnNextNews, true),
      positionPolicy: p.positionPolicy || 'ALLOW_ALL',
      maxTradesPerMonth: p.maxTradesPerMonth ? Number(p.maxTradesPerMonth) : 0,
      intrabarMode: p.intrabarMode || 'CONSERVATIVE',
      trendFilter: {
        enabled: false,
        emaPeriod: Number(p.emaPeriod || p.trendFilter?.emaPeriod || 200)
      },
      volatilityFilter: {
        enabled: false,
        atrPeriod: Number(p.atrPeriod || p.volatilityFilter?.atrPeriod || 14),
        minAtrPips: Number(p.minAtrPips || p.volatilityFilter?.minAtrPips || 0),
        maxAtrPips: Number(p.maxAtrPips || p.volatilityFilter?.maxAtrPips || 0)
      },
      startYear,
      endYear,
      startUtcSec: Math.floor(rangeStartMs / 1000),
      endUtcSec: Math.floor(rangeEndMs / 1000)
    };

    let result = runBacktestV2(combinedEvents, priceData.candles, userConfig);
    let intrabarFeedNote = '';
    const m1MergedMap = new Map();
    const attemptedTimes = new Set();
    let totalMissingM1 = 0;
    let truncatedM1 = false;
    const MAX_M1_WINDOWS = 40;

    if (userConfig.intrabarMode === 'M1_DRILLDOWN' && tf.code !== 'M1') {
      const tfBarSec = TF_FETCH_META[tf.code]?.barSec || 14400;
      for (let pass = 0; pass < 3; pass++) {
        const pending = (result.ambiguousBarTimes || []).filter((t) => !attemptedTimes.has(t));
        if (pending.length === 0) break;
        const remainingBudget = MAX_M1_WINDOWS - attemptedTimes.size;
        if (remainingBudget <= 0) {
          truncatedM1 = true;
          break;
        }
        const batch = pending.slice(0, remainingBudget);
        if (pending.length > remainingBudget) truncatedM1 = true;
        for (const t of batch) attemptedTimes.add(t);

        const m1Res = await fetchM1WindowsV2({
          instrument: inst.code,
          barTimesSec: batch,
          barSec: tfBarSec,
          maxWindows: remainingBudget,
          concurrency: 4
        });
        for (const [k, v] of m1Res.map.entries()) m1MergedMap.set(k, v);
        totalMissingM1 += m1Res.missing;
        if (m1Res.truncated) truncatedM1 = true;

        result = runBacktestV2(combinedEvents, priceData.candles, {
          ...userConfig,
          intrabarM1Map: m1MergedMap
        });
      }

      const im = result.intrabarMeta || {};
      const parts = [];
      if (im.m1ResolvedBars > 0) parts.push(im.m1ResolvedBars + ' bar M1 akurat');
      if (im.m1TieBars > 0) parts.push(im.m1TieBars + ' seri-1m');
      if (im.fallbackBars > 0) parts.push(im.fallbackBars + ' fallback');
      intrabarFeedNote = parts.length > 0 ? (' | M1-Check: ' + parts.join(', ')) : ' | M1-Check: 0 bentrok';
      if (totalMissingM1 > 0) {
        warnings.push('Data M1 tidak tersedia untuk ' + totalMissingM1 + ' candle bentrok (fallback CONSERVATIVE).');
      }
      if (truncatedM1) {
        warnings.push('Candle bentrok melebihi batas ' + MAX_M1_WINDOWS + ' bar M1; sisanya memakai fallback CONSERVATIVE.');
      }
      if (im.m1TieBars > 0) {
        warnings.push(im.m1TieBars + ' candle masih menyentuh SL/TP di menit M1 yang sama (fallback CONSERVATIVE).');
      }
    }
    const includeCandles = parseBool(p.includeCandles, true);
    const candlesFormat = String(p.candlesFormat || 'objects').toLowerCase();

    let outCandles = [];
    let actualFormat = 'none';
    if (includeCandles) {
      if (candlesFormat === 'tuples' || result.chartCandles.length > 25000) {
        outCandles = result.chartCandles.map((c) => [c.time, c.open, c.high, c.low, c.close]);
        actualFormat = 'tuples';
      } else {
        outCandles = result.chartCandles.map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close
        }));
        actualFormat = 'objects';
      }
    }

    const newsSourceLabel = [
      ffEvents.length ? `ForexFactory(${ffEvents.length})` : null,
      tvEvents.length ? `TradingView(${tvEvents.length})` : null
    ].filter(Boolean).join(' + ') || 'Tidak ada';

    if (warnings.length === 0) {
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    return res.status(200).json({
      ok: true,
      version: 'v2',
      timezone: result.timezone,
      dataMeta: {
        instrument: priceData.instrument,
        timeframe: priceData.timeframe,
        feed: priceData.feed + intrabarFeedNote,
        intrabarMeta: result.intrabarMeta || null,
        newsSource: newsSourceLabel,
        requestedStartISO: new Date(rangeStartMs).toISOString(),
        requestedEndISO: new Date(rangeEndMs).toISOString(),
        actualStartISO: priceData.actualStartISO,
        actualEndISO: priceData.actualEndISO,
        barCount: priceData.barCount,
        warnings,
        tvWindows: `${tvResult.okWindows}/${tvResult.totalWindows}`,
        timeframeMaxDays: Object.fromEntries(Object.entries(TF_FETCH_META).map(([k, v]) => [k, v.maxDays]))
      },
      config: result.config,
      summary: result.summary,
      yearlyBreakdown: result.yearlyBreakdown,
      byCatalyst: result.byCatalyst,
      trades: result.trades,
      candlesFormat: actualFormat,
      chartCandles: outCandles
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
}
