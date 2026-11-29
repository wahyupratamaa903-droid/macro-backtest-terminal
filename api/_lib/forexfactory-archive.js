import { createRequire } from 'module';
import { toWibParts, formatCalValue } from './classifier.js';

const require = createRequire(import.meta.url);
let VERIFIED_SNAPSHOT = [];
try {
  VERIFIED_SNAPSHOT = require('../_data/ff-verified-2007-2025.json');
} catch (_) {
  VERIFIED_SNAPSHOT = [];
}

const HF_FILTER_BASE =
  'https://datasets-server.huggingface.co/filter?dataset=Ehsanrs2%2FForex_Factory_Calendar&config=default&split=train';

const INDICATORS = [
  {
    rawEvent: 'Non-Farm Employment Change',
    code: 'NFP',
    display: 'Non-Farm Employment Change',
    unit: 'K',
    offsets: [0, 100, 200]
  },
  {
    rawEvent: 'CPI y/y',
    code: 'CPI',
    display: 'CPI y/y',
    unit: '%',
    offsets: [0, 100, 200]
  },
  {
    rawEvent: 'Federal Funds Rate',
    code: 'BUNGA',
    display: 'Fed Funds Rate',
    unit: '%',
    offsets: [0, 100]
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJsonWithRetry(url, retries = 4) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (resp.ok) return await resp.json();
    } catch (_) {}
    if (attempt < retries) await sleep(600 * attempt);
  }
  throw new Error(`Gagal mengunduh chunk setelah ${retries} percobaan: ${url}`);
}

function getExactUsReleaseTimeWIB(wibDateISO, code) {
  const [y, m, d] = wibDateISO.split('-').map(Number);
  const probeUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    timeZoneName: 'shortOffset'
  }).formatToParts(probeUtc);

  const offsetText = tzParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT-5';
  const match = offsetText.match(/GMT([+-]\d+)/);
  const nyOffset = match ? parseInt(match[1], 10) : -5;

  if (code === 'BUNGA') {
    return nyOffset === -4 ? '01:00' : '02:00';
  }
  return nyOffset === -4 ? '19:30' : '20:30';
}

function parseFfNumber(raw, code) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '-' || str.toLowerCase() === 'null' || str.toLowerCase() === 'nan') {
    return null;
  }
  const hasK = /k$/i.test(str);
  const hasM = /m$/i.test(str);
  let num = parseFloat(str.replace(/[%$,kKmM\s]/g, ''));
  if (Number.isNaN(num)) return null;

  if (code === 'NFP') {
    if (hasM) num = num * 1000;
    else if (!hasK && Math.abs(num) >= 1000) num = num / 1000;
  }
  return num;
}

function normalizeFfRow(isoDateStr, spec, prevRaw, fcstRaw, actRaw, sourceLabel, fixArchiveClock = false) {
  const dt = new Date(isoDateStr);
  if (Number.isNaN(dt.getTime())) return null;

  const wib = toWibParts(dt.toISOString());
  if (!wib) return null;

  const exactTimeWIB = fixArchiveClock
    ? getExactUsReleaseTimeWIB(wib.dateISO, spec.code)
    : wib.timeWIB;

  const prevNum = parseFfNumber(prevRaw, spec.code);
  const fcstNum = parseFfNumber(fcstRaw, spec.code);
  const actNum = parseFfNumber(actRaw, spec.code);

  const prevStr = prevNum !== null ? formatCalValue(prevNum, spec.unit, '', spec.code) : '';
  const fcstStr = fcstNum !== null ? formatCalValue(fcstNum, spec.unit, '', spec.code) : '';
  const actStr = actNum !== null ? formatCalValue(actNum, spec.unit, '', spec.code) : '';

  return {
    id: `FF_${spec.code}_${wib.dateISO}_${exactTimeWIB}`,
    dateISO: wib.dateISO,
    timeWIB: exactTimeWIB,
    year: wib.year,
    monthIndex: wib.monthIndex,
    monthName: wib.monthName,
    day: wib.day,
    currency: 'USD',
    importance: 1,
    code: spec.code,
    event: spec.display,
    previous: prevStr,
    previousNum: prevNum,
    forecast: fcstStr,
    forecastNum: fcstNum,
    actual: actStr,
    actualNum: actNum,
    unit: spec.unit,
    source: sourceLabel
  };
}

async function fetchHfIndicatorAllYears(spec, startYear, endYear) {
  const whereClause = encodeURIComponent(
    `"Currency"='USD' AND "Event"='${spec.rawEvent}'`
  );

  const results = [];
  for (const offset of spec.offsets) {
    const url = `${HF_FILTER_BASE}&where=${whereClause}&offset=${offset}&length=100`;
    const json = await fetchJsonWithRetry(url);
    const rows = Array.isArray(json?.rows) ? json.rows : [];

    for (const item of rows) {
      const r = item?.row;
      if (!r || r.Currency !== 'USD') continue;
      const ev = normalizeFfRow(
        r.DateTime,
        spec,
        r.Previous,
        r.Forecast,
        r.Actual,
        'Forex Factory Verified Archive',
        true
      );
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      results.push(ev);
    }
    await sleep(250);
  }
  return results;
}

async function fetchForexFactoryWeekly(startYear, endYear) {
  const currentYear = new Date().getUTCFullYear();
  if (endYear < currentYear - 1) return [];

  try {
    const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(3500)
    });
    if (!resp.ok) return [];
    const rows = await resp.json();
    if (!Array.isArray(rows)) return [];

    const results = [];
    for (const r of rows) {
      if (String(r.country || '').toUpperCase() !== 'USD') continue;
      const titleLower = String(r.title || '').trim().toLowerCase();
      const spec = INDICATORS.find((s) => s.rawEvent.toLowerCase() === titleLower);
      if (!spec) continue;

      const ev = normalizeFfRow(
        r.date,
        spec,
        r.previous,
        r.forecast,
        r.actual,
        'Forex Factory Official Feed',
        false
      );
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      results.push(ev);
    }
    return results;
  } catch (_) {
    return [];
  }
}

export async function fetchForexFactoryEvents(startYear, endYear) {
  const results = [];

  if (endYear >= 2025) {
    const weekly = await fetchForexFactoryWeekly(startYear, endYear);
    results.push(...weekly);
  }

  if (startYear <= 2025) {
    if (Array.isArray(VERIFIED_SNAPSHOT) && VERIFIED_SNAPSHOT.length > 0) {
      const localRows = VERIFIED_SNAPSHOT.filter(
        (ev) => ev.year >= startYear && ev.year <= endYear
      );
      results.push(...localRows);
    } else {
      for (const spec of INDICATORS) {
        const rows = await fetchHfIndicatorAllYears(spec, startYear, endYear);
        results.push(...rows);
      }
    }
  }

  return results;
}
