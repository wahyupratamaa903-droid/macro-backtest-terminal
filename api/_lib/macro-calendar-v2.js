import { toWibParts, formatCalValue, classifyEventCode } from './classifier.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function buildYearWindows(year) {
  return [
    [`${year - 1}-12-31T00:00:00.000Z`, `${year}-03-01T00:00:00.000Z`, year],
    [`${year}-03-01T00:00:00.000Z`, `${year}-05-01T00:00:00.000Z`, year],
    [`${year}-05-01T00:00:00.000Z`, `${year}-07-01T00:00:00.000Z`, year],
    [`${year}-07-01T00:00:00.000Z`, `${year}-09-01T00:00:00.000Z`, year],
    [`${year}-09-01T00:00:00.000Z`, `${year}-11-01T00:00:00.000Z`, year],
    [`${year}-11-01T00:00:00.000Z`, `${year + 1}-01-02T00:00:00.000Z`, year]
  ];
}

async function fetchTradingViewWindowWithRetry(fromISO, toISO, targetYear, { retries = 2, timeoutMs = 9000 } = {}) {
  const url = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}&countries=US`;
  let lastErr = 'Unknown error';

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Origin: 'https://www.tradingview.com',
          Referer: 'https://www.tradingview.com/'
        },
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await sleep(500 * (attempt + 1) + Math.floor(Math.random() * 300));
          continue;
        }
        return { ok: false, targetYear, fromISO, toISO, error: lastErr, events: [] };
      }

      const json = await res.json();
      const rows = Array.isArray(json?.result) ? json.result : [];
      const normalized = [];

      for (const r of rows) {
        const wib = toWibParts(r.date);
        if (!wib || wib.year !== targetYear) continue;

        const matched = classifyEventCode(r.title, r.indicator, r.period);
        if (!matched) continue;
        if (Number(r.importance ?? 0) < 0) continue;

        const prevStr = formatCalValue(r.previous, r.unit, r.scale, matched.code);
        const fcstStr = r.forecast !== null && r.forecast !== undefined
          ? formatCalValue(r.forecast, r.unit, r.scale, matched.code)
          : null;
        const actStr = formatCalValue(r.actual, r.unit, r.scale, matched.code);

        normalized.push({
          id: `TV_${r.id || `${matched.code}_${wib.dateISO}_${wib.timeWIB}`}`,
          dateISO: wib.dateISO,
          timeWIB: wib.timeWIB,
          year: wib.year,
          monthIndex: wib.monthIndex,
          monthName: wib.monthName,
          day: wib.day,
          currency: r.currency || 'USD',
          importance: r.importance ?? 0,
          code: matched.code,
          event: matched.display,
          previous: prevStr,
          previousNum: r.previous != null ? Number(r.previous) : null,
          forecast: fcstStr,
          forecastNum: r.forecast != null ? Number(r.forecast) : null,
          actual: actStr,
          actualNum: r.actual != null ? Number(r.actual) : null,
          unit: r.unit || '',
          source: 'TradingView Economic Calendar'
        });
      }

      return { ok: true, targetYear, fromISO, toISO, error: null, events: normalized };
    } catch (err) {
      lastErr = String(err?.message || err);
      if (attempt < retries) {
        await sleep(500 * (attempt + 1) + Math.floor(Math.random() * 300));
        continue;
      }
    }
  }

  return { ok: false, targetYear, fromISO, toISO, error: lastErr, events: [] };
}

export async function fetchTradingViewRangeV2(startYear, endYear, { concurrency = 6, retries = 2 } = {}) {
  const windows = [];
  for (let y = startYear; y <= endYear; y++) {
    windows.push(...buildYearWindows(y));
  }

  const results = await runWithConcurrency(windows, concurrency, ([fromISO, toISO, yr]) =>
    fetchTradingViewWindowWithRetry(fromISO, toISO, yr, { retries })
  );

  const byId = new Map();
  const failedWindows = [];
  const byYear = {};

  for (const r of results) {
    if (!r.ok) {
      failedWindows.push({
        year: r.targetYear,
        fromISO: r.fromISO.slice(0, 10),
        toISO: r.toISO.slice(0, 10),
        error: r.error
      });
      continue;
    }
    byYear[r.targetYear] = (byYear[r.targetYear] || 0) + r.events.length;
    for (const ev of r.events) {
      byId.set(ev.id, ev);
    }
  }

  return {
    events: Array.from(byId.values()),
    totalWindows: windows.length,
    okWindows: windows.length - failedWindows.length,
    failedWindows,
    byYear
  };
}
