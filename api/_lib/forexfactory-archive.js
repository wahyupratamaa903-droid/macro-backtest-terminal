const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const HF_DATASET = 'Ehsanrs2%2FForex_Factory_Calendar';
const HF_SEARCH_BASE = `https://datasets-server.huggingface.co/search?dataset=${HF_DATASET}&config=default&split=train`;

function getFieldCI(obj, candidates) {
  if (!obj || typeof obj !== 'object') return undefined;
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    const found = keys.find(k => k.toLowerCase() === cand.toLowerCase());
    if (found !== undefined && obj[found] !== null && obj[found] !== undefined) {
      return obj[found];
    }
  }
  return undefined;
}

function mapEventCode(rawTitle) {
  const title = String(rawTitle || '').trim().toLowerCase();
  if (title === 'non-farm employment change' || title === 'nonfarm payrolls') {
    return { code: 'NFP', event: 'Non-Farm Employment Change' };
  }
  if (title === 'cpi y/y') {
    return { code: 'CPI', event: 'CPI y/y' };
  }
  if (title === 'federal funds rate') {
    return { code: 'BUNGA', event: 'Fed Funds Rate' };
  }
  return null;
}

function cleanValue(val, code) {
  if (val === null || val === undefined) return '';
  let str = String(val).trim();
  if (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'nan' || str === '-') {
    return '';
  }
  if (code === 'CPI') {
    const num = parseFloat(str.replace(/[%$,\s]/g, ''));
    if (!Number.isNaN(num)) return `${num.toFixed(1)}%`;
  }
  return str;
}

// Konversi waktu NY (EST/EDT) ke UTC ms apabila dataset memisahkan kolom Date & Time
function parseNyDateTimeToUtcMs(dateStr, timeStr) {
  const dClean = String(dateStr || '').trim();
  const tClean = String(timeStr || '').trim().toLowerCase();
  if (!dClean) return NaN;

  // Jika sudah ISO lengkap dengan zona waktu
  if (dClean.includes('T') && (dClean.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(dClean))) {
    return new Date(dClean).getTime();
  }

  const baseDate = new Date(dClean);
  if (Number.isNaN(baseDate.getTime())) return NaN;

  const year = baseDate.getUTCFullYear();
  const month = baseDate.getUTCMonth() + 1;
  const day = baseDate.getUTCDate();

  let hour = 8;
  let minute = 30;
  const mTime = tClean.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/);
  if (mTime) {
    hour = parseInt(mTime[1], 10);
    minute = parseInt(mTime[2], 10);
    const ampm = mTime[3];
    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
  }

  // Hitung offset America/New_York (EST = -5, EDT = -4) pada tanggal tersebut
  const probeUtc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    timeZoneName: 'shortOffset'
  }).formatToParts(probeUtc);
  const offsetText = tzParts.find(p => p.type === 'timeZoneName')?.value || 'GMT-5';
  const offsetMatch = offsetText.match(/GMT([+-]\d+)/);
  const nyOffsetHours = offsetMatch ? parseInt(offsetMatch[1], 10) : -5;

  return Date.UTC(year, month - 1, day, hour - nyOffsetHours, minute, 0);
}

function buildWibEvent(utcMs, mapped, previous, forecast, actual, sourceLabel) {
  if (Number.isNaN(utcMs)) return null;
  const wib = new Date(utcMs + 7 * 3600 * 1000);
  const year = wib.getUTCFullYear();
  const monthIndex = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');

  return {
    year,
    monthIndex,
    month: MONTHS_ID[monthIndex - 1],
    day,
    timeWIB: `${hh}:${mm}`,
    dateISO: `${year}-${String(monthIndex).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    code: mapped.code,
    event: mapped.event,
    previous: cleanValue(previous, mapped.code),
    forecast: cleanValue(forecast, mapped.code),
    actual: cleanValue(actual, mapped.code),
    source: sourceLabel
  };
}

async function searchHfIndicator(queryText, startYear, endYear) {
  const offsets = [0, 100, 200, 300];
  const encodedQuery = encodeURIComponent(queryText);

  const settled = await Promise.allSettled(
    offsets.map(async (offset) => {
      const url = `${HF_SEARCH_BASE}&query=${encodedQuery}&offset=${offset}&length=100`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return [];
      const json = await resp.json();
      return Array.isArray(json?.rows) ? json.rows : [];
    })
  );

  const events = [];
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      const r = item?.row;
      if (!r) continue;

      const curr = String(getFieldCI(r, ['Currency', 'Country', 'Curr']) || '').trim().toUpperCase();
      if (curr !== 'USD') continue;

      const rawEvent = getFieldCI(r, ['Event', 'Title', 'Name', 'Indicator']);
      const mapped = mapEventCode(rawEvent);
      if (!mapped) continue;

      const rawDateTime = getFieldCI(r, ['DateTime', 'Timestamp', 'Date', 'ReleaseDate']);
      const rawTime = getFieldCI(r, ['Time', 'ReleaseTime']);
      const utcMs = parseNyDateTimeToUtcMs(rawDateTime, rawTime);

      const prev = getFieldCI(r, ['Previous', 'Prev']);
      const fcst = getFieldCI(r, ['Forecast', 'Consensus', 'Fcst']);
      const act = getFieldCI(r, ['Actual', 'Act']);

      const ev = buildWibEvent(utcMs, mapped, prev, fcst, act, 'Forex Factory Verified Archive');
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      events.push(ev);
    }
  }

  return events;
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

    const events = [];
    for (const r of rows) {
      if (String(r.country || '').toUpperCase() !== 'USD') continue;
      const mapped = mapEventCode(r.title);
      if (!mapped) continue;

      const utcMs = new Date(r.date).getTime();
      const ev = buildWibEvent(
        utcMs,
        mapped,
        r.previous,
        r.forecast,
        r.actual,
        'Forex Factory Official Feed'
      );
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      events.push(ev);
    }
    return events;
  } catch (_) {
    return [];
  }
}

export async function fetchForexFactoryEvents(startYear, endYear) {
  const tasks = [fetchForexFactoryWeekly(startYear, endYear)];

  if (startYear <= 2025) {
    tasks.push(
      searchHfIndicator('Non-Farm Employment Change', startYear, endYear),
      searchHfIndicator('CPI y/y', startYear, endYear),
      searchHfIndicator('Federal Funds Rate', startYear, endYear)
    );
  }

  const results = await Promise.all(tasks);
  return results.flat();
}
