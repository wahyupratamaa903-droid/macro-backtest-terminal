const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const HF_DATASET = 'Ehsanrs2%2FForex_Factory_Calendar';
const HF_FILTER_BASE = `https://datasets-server.huggingface.co/filter?dataset=${HF_DATASET}&config=default&split=train`;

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

function cleanCellValue(val) {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'nan' || str === '-') {
    return '';
  }
  return str;
}

function toWibEventObject(isoDateStr, mapped, previous, forecast, actual, sourceLabel) {
  const dt = new Date(isoDateStr);
  if (Number.isNaN(dt.getTime())) return null;

  // Konversi tepat dari offset ISO asli ke WIB (UTC+7)
  const wib = new Date(dt.getTime() + 7 * 3600 * 1000);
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
    previous: cleanCellValue(previous),
    forecast: cleanCellValue(forecast),
    actual: cleanCellValue(actual),
    source: sourceLabel
  };
}

// Tarik arsip historis Forex Factory (2007 - Apr 2025) dari Hugging Face Datasets Server
async function fetchHuggingFaceForexFactory(startYear, endYear) {
  if (startYear > 2025) return [];

  const whereClause = encodeURIComponent(
    `"Currency"='USD' AND ("Event"='Non-Farm Employment Change' OR "Event"='CPI y/y' OR "Event"='Federal Funds Rate')`
  );

  // Total baris NFP + CPI y/y + Federal Funds Rate (2007-2025) sekitar ~560 baris -> 7 halaman x 100 baris paralel
  const offsets = [0, 100, 200, 300, 400, 500, 600];
  const responses = await Promise.allSettled(
    offsets.map(async (offset) => {
      const url = `${HF_FILTER_BASE}&where=${whereClause}&offset=${offset}&length=100`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return [];
      const json = await resp.json();
      return Array.isArray(json?.rows) ? json.rows : [];
    })
  );

  const events = [];
  for (const res of responses) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      const r = item?.row;
      if (!r || r.Currency !== 'USD') continue;
      const mapped = mapEventCode(r.Event);
      if (!mapped) continue;

      const ev = toWibEventObject(
        r.DateTime,
        mapped,
        r.Previous,
        r.Forecast,
        r.Actual,
        'Forex Factory Archive (Verified)'
      );
      if (!ev) continue;
      if (ev.year < startYear || ev.year > endYear) continue;
      events.push(ev);
    }
  }

  return events;
}

// Tarik kalender minggu berjalan langsung dari feed resmi Forex Factory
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
      if (r.country !== 'USD') continue;
      const mapped = mapEventCode(r.title);
      if (!mapped) continue;

      const ev = toWibEventObject(
        r.date,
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
  const [weeklyEvents, archiveEvents] = await Promise.all([
    fetchForexFactoryWeekly(startYear, endYear),
    fetchHuggingFaceForexFactory(startYear, endYear)
  ]);

  // Prioritaskan data terbaru minggu ini, lalu arsip historis Forex Factory
  return [...weeklyEvents, ...archiveEvents];
}
