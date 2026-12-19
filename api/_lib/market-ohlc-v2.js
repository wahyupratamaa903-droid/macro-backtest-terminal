import { XAU_H4_2010_2019 } from './xau-archive-2010-2019.js';
import { resolveInstrument, resolveTimeframe, aggregateBars } from './backtest-engine-v2.js';

const DAY_MS = 86400 * 1000;
const HOUR_MS = 3600 * 1000;

export const TF_FETCH_META = {
  M1:  { dukascopy: '1MIN',  chunkDays: 1.25, maxDays: 31,   barSec: 60,    warmupDays: 2 },
  M5:  { dukascopy: '5MIN',  chunkDays: 6,    maxDays: 120,  barSec: 300,   warmupDays: 3 },
  M15: { dukascopy: '15MIN', chunkDays: 18,   maxDays: 370,  barSec: 900,   warmupDays: 7 },
  M30: { dukascopy: '30MIN', chunkDays: 36,   maxDays: 740,  barSec: 1800,  warmupDays: 10 },
  H1:  { dukascopy: '1HOUR', chunkDays: 75,   maxDays: 1830, barSec: 3600,  warmupDays: 20 },
  H2:  { dukascopy: '1HOUR', chunkDays: 75,   maxDays: 1830, barSec: 7200,  warmupDays: 30, aggregateTo: 7200 },
  H4:  { dukascopy: '4HOUR', chunkDays: 340,  maxDays: 6600, barSec: 14400, warmupDays: 45 }
};

function roundPrice(val, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round(Number(val) * f) / f;
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const count = Math.min(limit, items.length);
  const runners = Array.from({ length: count }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchDukascopyChunk({ symbol, interval, chunkStartMs, chunkEndMs, decimals, barSec, retries = 2 }) {
  const url = `https://freeserv.dukascopy.com/2.0/index.php?path=chart%2Fjson3&splits=true&stocks=true&time_direction=P&jsonp=_cb&last_update=${Math.floor(chunkEndMs)}&offer_side=B&instrument=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=2000`;
  let lastError = 'Unknown error';

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: {
          Referer: 'https://freeserv.dukascopy.com/',
          'User-Agent': 'Mozilla/5.0 (MacroBacktestV2/1.0)'
        },
        signal: AbortSignal.timeout(9000)
      });
      if (!resp.ok) {
        lastError = `HTTP ${resp.status}`;
        if ((resp.status === 429 || resp.status >= 500) && attempt < retries) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        return { ok: false, error: lastError, bars: [] };
      }

      const text = await resp.text();
      const match = text.match(/_cb\(([\s\S]*)\);?\s*$/);
      if (!match) {
        lastError = `Non-JSONP (len=${text.length})`;
        return { ok: false, error: lastError, bars: [] };
      }

      let rows;
      try {
        rows = JSON.parse(match[1]);
      } catch (_) {
        lastError = 'Invalid JSON body';
        return { ok: false, error: lastError, bars: [] };
      }
      if (!Array.isArray(rows) || rows.length === 0) return { ok: true, error: null, bars: [] };

      const bars = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!Array.isArray(r) || r.length < 5) continue;
        const openMs = Number(r[0]);
        if (!Number.isFinite(openMs) || openMs < chunkStartMs || openMs > chunkEndMs) continue;
        if (new Date(openMs).getUTCDay() === 6) continue;

        const o = Number(r[1]);
        const h = Number(r[2]);
        const l = Number(r[3]);
        const c = Number(r[4]);
        if ([o, h, l, c].some((v) => !Number.isFinite(v) || v <= 0)) continue;

        const time = Math.floor(openMs / 1000);
        bars.push({
          time,
          closeTime: time + barSec,
          open: roundPrice(o, decimals),
          high: roundPrice(Math.max(o, h, l, c), decimals),
          low: roundPrice(Math.min(o, h, l, c), decimals),
          close: roundPrice(c, decimals)
        });
      }
      return { ok: true, error: null, bars };
    } catch (err) {
      lastError = err?.cause?.code || err?.message || String(err);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
    }
  }
  return { ok: false, error: lastError, bars: [] };
}

async function fetchPaxgH4Backup(startMs, endMs) {
  const effectiveStart = Math.max(startMs, Date.UTC(2019, 8, 1));
  if (effectiveStart >= endMs) return [];

  const stepMs = 1000 * 4 * HOUR_MS;
  const chunks = [];
  for (let t = effectiveStart; t < endMs; t += stepMs) {
    chunks.push({ start: t, end: Math.min(endMs, t + stepMs - 1) });
  }

  const settled = await runWithConcurrency(chunks, 4, async (ch) => {
    try {
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT&interval=4h&startTime=${ch.start}&endTime=${ch.end}&limit=1000`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return [];
      const rows = await resp.json();
      if (!Array.isArray(rows)) return [];
      return rows
        .filter((r) => {
          const d = new Date(Number(r[0])).getUTCDay();
          return d !== 6 && d !== 0;
        })
        .map((r) => {
          const time = Math.floor(Number(r[0]) / 1000);
          return {
            time,
            closeTime: time + 14400,
            open: roundPrice(r[1], 2),
            high: roundPrice(r[2], 2),
            low: roundPrice(r[3], 2),
            close: roundPrice(r[4], 2)
          };
        });
    } catch (_) {
      return [];
    }
  });

  return settled.flat().sort((a, b) => a.time - b.time);
}

export async function fetchMarketCandlesV2({
  instrument = 'XAUUSD',
  timeframe = 'H4',
  startMs,
  endMs,
  concurrency = 6
}) {
  const inst = resolveInstrument(instrument);
  const tf = resolveTimeframe(timeframe);
  const meta = TF_FETCH_META[tf.code] || TF_FETCH_META.H4;

  const nowMs = Date.now();
  const safeStartMs = Math.max(Date.UTC(2007, 0, 1), Math.floor(Number(startMs)));
  const safeEndMs = Math.min(nowMs, Math.floor(Number(endMs)));
  if (!Number.isFinite(safeStartMs) || !Number.isFinite(safeEndMs) || safeStartMs >= safeEndMs) {
    throw new Error('Rentang tanggal tidak valid.');
  }

  const spanDays = (safeEndMs - safeStartMs) / DAY_MS;
  if (spanDays > meta.maxDays) {
    throw new Error(
      `Rentang ${Math.ceil(spanDays)} hari melebihi batas maksimum ${meta.maxDays} hari untuk timeframe ${tf.code}. Persempit rentang tanggal atau gunakan timeframe lebih besar.`
    );
  }

  const warnings = [];
  const barMap = new Map();
  let usedArchiveFallback = false;
  let usedBackup = false;

  const chunkMs = meta.chunkDays * DAY_MS;
  const estChunks = Math.ceil((safeEndMs - safeStartMs) / chunkMs);
  if (estChunks > 60) {
    throw new Error(`Jumlah potongan data (${estChunks}) terlalu besar untuk satu permintaan ${tf.code}. Persempit rentang tanggal.`);
  }

  const fetchBarSec = meta.aggregateTo ? 3600 : meta.barSec;
  const chunks = [];
  for (let t = safeStartMs; t < safeEndMs; t += chunkMs) {
    chunks.push({
      symbol: inst.dukascopy,
      interval: meta.dukascopy,
      chunkStartMs: t,
      chunkEndMs: Math.min(safeEndMs, t + chunkMs + fetchBarSec * 1000),
      decimals: inst.decimals,
      barSec: fetchBarSec
    });
  }

  // Primary: pure Dukascopy Spot on one uniform UTC grid (never mix archive 03/07/... with Dukascopy 00/04/...)
  const chunkResults = await runWithConcurrency(chunks, concurrency, fetchDukascopyChunk);
  const failedChunks = chunkResults.filter((r) => !r.ok).length;
  const liveList = chunkResults.flatMap((r) => r.bars);
  const dukaBarsCount = liveList.length;

  if (failedChunks > 0) {
    const reasons = Array.from(new Set(chunkResults.filter((r) => !r.ok && r.error).map((r) => r.error))).slice(0, 3);
    warnings.push(`${failedChunks}/${chunks.length} potongan data Dukascopy gagal diambil setelah retry${reasons.length ? ` (${reasons.join(', ')})` : ''}.`);
  }

  if (meta.aggregateTo) {
    const aggregated = aggregateBars(liveList, meta.aggregateTo);
    for (const b of aggregated) {
      if (b.time * 1000 >= safeStartMs && b.time * 1000 <= safeEndMs) {
        barMap.set(b.time, b);
      }
    }
  } else {
    for (const b of liveList) {
      if (b.time * 1000 >= safeStartMs && b.time * 1000 <= safeEndMs) {
        barMap.set(b.time, b);
      }
    }
  }

  // Fallback ONLY if Dukascopy returned zero bars at all (avoid mixing two different UTC grids)
  if (dukaBarsCount === 0 && inst.code === 'XAUUSD' && tf.code === 'H4') {
    if (Array.isArray(XAU_H4_2010_2019) && XAU_H4_2010_2019.length > 0) {
      for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
        const r = XAU_H4_2010_2019[i];
        const openSec = Number(r[0]);
        const openMs = openSec * 1000;
        if (openMs >= safeStartMs && openMs <= safeEndMs) {
          usedArchiveFallback = true;
          barMap.set(openSec, {
            time: openSec,
            closeTime: openSec + 14400,
            open: roundPrice(r[1], inst.decimals),
            high: roundPrice(r[2], inst.decimals),
            low: roundPrice(r[3], inst.decimals),
            close: roundPrice(r[4], inst.decimals)
          });
        }
      }
    }
    const backup = await fetchPaxgH4Backup(safeStartMs, safeEndMs);
    if (backup.length > 0) {
      usedBackup = true;
      for (const b of backup) {
        if (!usedArchiveFallback || b.time * 1000 > Date.UTC(2019, 11, 17, 7, 0, 0)) {
          barMap.set(b.time, b);
        }
      }
    }
    if (usedArchiveFallback || usedBackup) {
      warnings.push('Feed Dukascopy kosong; menggunakan fallback arsip statis / PAXGUSDT H4.');
    }
  }

  const candles = Array.from(barMap.values()).sort((a, b) => a.time - b.time);
  const actualStartMs = candles.length ? candles[0].time * 1000 : null;
  const actualEndMs = candles.length ? candles[candles.length - 1].time * 1000 : null;

  if (!candles.length) {
    warnings.push(`Tidak ada candle ${inst.code} ${tf.code} yang dikembalikan untuk rentang ini.`);
  } else if (inst.code === 'EURUSD' && ['M1', 'M5', 'M15', 'M30'].includes(tf.code) && safeStartMs < Date.UTC(2012, 0, 1)) {
    warnings.push(`Catatan data Dukascopy: riwayat EUR/USD ${tf.code} sebelum 2012 berpotensi tidak lengkap; periksa actualStartISO.`);
  }
  if (meta.aggregateTo) {
    warnings.push('Timeframe H2 dibentuk dari agregasi 2 candle H1 Dukascopy (UTC).');
  }

  const feedParts = [];
  if (dukaBarsCount > 0) feedParts.push(`Dukascopy Spot ${inst.label} ${meta.dukascopy}${meta.aggregateTo ? '->H2' : ''}`);
  if (usedArchiveFallback) feedParts.push('Static XAUUSD H4 Fallback (2010-2019)');
  if (usedBackup) feedParts.push('Binance PAXGUSDT H4 Backup');

  return {
    instrument: inst.code,
    timeframe: tf.code,
    pipSize: inst.pipSize,
    decimals: inst.decimals,
    requestedStartISO: new Date(safeStartMs).toISOString(),
    requestedEndISO: new Date(safeEndMs).toISOString(),
    actualStartISO: actualStartMs ? new Date(actualStartMs).toISOString() : null,
    actualEndISO: actualEndMs ? new Date(actualEndMs).toISOString() : null,
    barCount: candles.length,
    chunksOk: chunks.length - failedChunks,
    chunksTotal: chunks.length,
    feed: feedParts.join(' + ') || 'Tidak tersedia',
    warnings,
    candles
  };
}

export async function fetchM1WindowsV2({ instrument, barTimesSec, barSec, maxWindows = 40, concurrency = 4 }) {
  const inst = resolveInstrument(instrument);
  const uniqueTimes = [...new Set((barTimesSec || []).map(Number).filter((t) => Number.isFinite(t) && t > 0))].sort((a, b) => a - b);
  const capped = uniqueTimes.slice(0, Math.max(0, maxWindows));
  const truncated = uniqueTimes.length > capped.length;
  const m1Map = new Map();
  const failedTimes = [];

  if (capped.length === 0) {
    return { map: m1Map, requested: 0, fetched: 0, missing: 0, truncated, totalNeeded: uniqueTimes.length, failedTimes };
  }

  // Gabung bar berdekatan dalam rentang <= 24 jam (1440 menit < limit Dukascopy 2000)
  const MAX_SPAN_SEC = 24 * 3600;
  const groups = [];
  for (const t of capped) {
    const wEnd = t + barSec;
    const last = groups[groups.length - 1];
    if (last && (wEnd - last.startSec) <= MAX_SPAN_SEC) {
      last.endSec = Math.max(last.endSec, wEnd);
      last.times.push(t);
    } else {
      groups.push({ startSec: t, endSec: wEnd, times: [t] });
    }
  }

  const results = await runWithConcurrency(groups, concurrency, async (g) => {
    const res = await fetchDukascopyChunk({
      symbol: inst.dukascopy,
      interval: '1MIN',
      chunkStartMs: g.startSec * 1000,
      chunkEndMs: g.endSec * 1000 - 1,
      decimals: inst.decimals,
      barSec: 60,
      retries: 2
    });
    return { group: g, res };
  });

  for (const { group, res } of results) {
    if (!res.ok) {
      for (const t of group.times) failedTimes.push(t);
      continue;
    }
    const byTime = new Map();
    for (const b of res.bars) {
      if (b && Number.isFinite(b.time)) byTime.set(b.time, b);
    }
    const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
    for (const t of group.times) {
      const wEnd = t + barSec;
      const slice = sorted.filter((b) => b.time >= t && b.time < wEnd);
      if (slice.length > 0) m1Map.set(t, slice);
      else failedTimes.push(t);
    }
  }

  const fetched = capped.filter((t) => m1Map.has(t)).length;
  return {
    map: m1Map,
    requested: capped.length,
    fetched,
    missing: capped.length - fetched,
    truncated,
    totalNeeded: uniqueTimes.length,
    failedTimes
  };
}
