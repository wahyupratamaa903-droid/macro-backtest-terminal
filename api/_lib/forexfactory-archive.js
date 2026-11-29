import { toWibParts, formatCalValue } from './classifier.js';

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

function normalizeFfRow(isoDateStr, spec, prevRaw, fcstRaw, actRaw, sourceLabel) {
  const dt = new Date(isoDateStr);
  if (Number.isNaN(dt.getTime())) return null;

  const wib = toWibParts(dt.toISOString());
  if (!wib) return null;

  const prevNum = parseFfNumber(prevRaw, spec.code);
  const fcstNum = parseFfNumber(fcstRaw, spec.code);
  const actNum = parseFfNumber(actRaw, spec.code);

  const prevStr = prevNum !== null ? formatCalValue(prevNum, spec.unit, '', spec.code) : '';
  const fcstStr = fcstNum !== null ? formatCalValue(fcstNum, spec.unit, '', spec.code) : '';
  const actStr = actNum !== null ? formatCalValue(actNum, spec.unit, '', spec.code) : '';

  return {
    id: `FF_${spec.code}_${wib.dateISO}_${wib.timeWIB}`,
    dateISO: wib.dateISO,
    timeWIB: wib.timeWIB,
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

  const settled = await Promise.allSettled(
    spec.offsets.map(async (offset) => {
      const url = `${HF_FILTER_BASE}&where=${whereClause}&offset=${offset}&length=100`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return [];
      const json = await resp.json();
      return Array.isArray(json?.rows) ? json.rows : [];
    })
  );

  const results = [];
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      const r = item?.row;
      if (!r || r.Currency !== 'USD') continue;
      const ev = normalizeFfRow(
        r.DateTime,
        spec,
        r.Previous,
        r.Forecast,
        r.Actual,
        'Forex Factory Verified Archive'
      );
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      results.push(ev);
    }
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
        'Forex Factory Official Feed'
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
  const tasks = [fetchForexFactoryWeekly(startYear, endYear)];

  if (startYear <= 2025) {
    for (const spec of INDICATORS) {
      tasks.push(fetchHfIndicatorAllYears(spec, startYear, endYear));
    }
  }

  const settled = await Promise.all(tasks);
  return settled.flat();
}
