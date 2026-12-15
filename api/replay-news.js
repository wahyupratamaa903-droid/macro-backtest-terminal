import * as archiveMod from './_data/ff-verified-2007-2025.js';
import { fetchForexFactoryEvents } from './_lib/forexfactory-archive.js';

function getVerifiedArchiveRows() {
  if (Array.isArray(archiveMod.default)) return archiveMod.default;
  for (const val of Object.values(archiveMod)) {
    if (Array.isArray(val) && val.length > 0) return val;
  }
  return [];
}

function cleanVal(v) {
  if (v == null) return '-';
  const s = String(v).trim();
  return s ? s : '-';
}

function mapCategory(code, title) {
  const c = String(code || '').toUpperCase();
  if (c === 'NFP') return 'NFP';
  if (c === 'CPI') return 'CPI';
  if (c === 'RATE' || c === 'FOMC' || c === 'FED' || c === 'BUNGA') return 'SUKU BUNGA';

  const t = String(title || '').toLowerCase();
  if (/non-farm|nonfarm|\bnfp\b|employment change|payrolls/.test(t)) return 'NFP';
  if (/\bcpi\b|consumer price|inflasi/.test(t)) return 'CPI';
  if (/federal funds|fed funds|fomc|interest rate|suku bunga|fed rate|monetary policy/.test(t)) return 'SUKU BUNGA';
  return null;
}

// Koreksi tanggal WIB (14:00 EDT hari Rabu = 01:00 WIB hari Kamis) & angka Fed Funds Rate era <0.25%
function applyVerifiedRatePatch(dateIso, timeWib, category, actual, forecast, previous) {
  let fixedDate = dateIso;
  let act = actual;
  let fc = forecast;
  let prev = previous;

  if (category === 'SUKU BUNGA') {
    // 29 Apr 2020 (Rabu 14:00 EDT) -> 30 Apr 2020 (Kamis 01:00 WIB)
    if (fixedDate === '2020-04-29' && timeWib.startsWith('01:')) {
      fixedDate = '2020-04-30';
    }

    // Lengkapi angka Fed Funds Rate (<0.25%) pada arsip Forex Factory era ZIRP
    if (fixedDate === '2008-12-17') {
      if (act === '-') act = '<0.25%';
      if (fc === '-') fc = '0.5%';
      if (prev === '-') prev = '1.0%';
    } else if (fixedDate === '2015-12-17') {
      if (prev === '-') prev = '<0.25%';
    } else if (fixedDate === '2020-03-03') {
      if (fc === '-') fc = '1.25%';
    } else if (fixedDate === '2020-03-16') {
      if (act === '-') act = '<0.25%';
      if (fc === '-') fc = '<0.25%';
      if (prev === '-') prev = '1.25%';
    } else if (fixedDate === '2022-03-17') {
      if (prev === '-') prev = '<0.25%';
    } else if (
      (fixedDate >= '2009-01-01' && fixedDate <= '2015-11-30') ||
      (fixedDate >= '2020-04-01' && fixedDate <= '2022-02-15')
    ) {
      if (act === '-') act = '<0.25%';
      if (fc === '-') fc = '<0.25%';
      if (prev === '-') prev = '<0.25%';
    }
  }

  return { fixedDate, act, fc, prev };
}

function normalizeVerifiedRow(ev) {
  if (!ev || typeof ev !== 'object') return null;

  const title = String(ev.event ?? ev.title ?? ev.indicator ?? '').trim();
  const category = mapCategory(ev.code, title);
  if (!category || !title) return null;

  const rawDateIso = String(ev.dateISO ?? ev.date ?? '').trim().slice(0, 10);
  const timeWib = String(ev.timeWIB ?? ev.timeWib ?? '20:30').trim();
  const hhmmMatch = timeWib.match(/(\d{1,2}):(\d{2})/);
  const hhmm = hhmmMatch ? `${hhmmMatch[1].padStart(2, '0')}:${hhmmMatch[2]}` : '20:30';

  const { fixedDate, act, fc, prev } = applyVerifiedRatePatch(
    rawDateIso,
    hhmm,
    category,
    cleanVal(ev.actual ?? ev.actualStr),
    cleanVal(ev.forecast ?? ev.forecastStr),
    cleanVal(ev.previous ?? ev.previousStr)
  );

  let time = 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(fixedDate)) {
    const parsed = Date.parse(`${fixedDate}T${hhmm}:00+07:00`);
    if (Number.isFinite(parsed)) time = Math.floor(parsed / 1000);
  } else if (typeof ev.timestamp === 'number' && ev.timestamp > 1e8) {
    time = ev.timestamp > 1e11 ? Math.floor(ev.timestamp / 1000) : Math.floor(ev.timestamp);
  }

  if (!time) return null;

  return {
    time,
    category,
    impact: 'HIGH',
    title,
    actual: act,
    forecast: fc,
    previous: prev,
    note: '',
    country: 'Amerika Serikat'
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    const dedup = new Map();
    const baseRows = getVerifiedArchiveRows();

    for (const row of baseRows) {
      const norm = normalizeVerifiedRow(row);
      if (norm) {
        dedup.set(`${norm.time}-${norm.title.toLowerCase()}`, norm);
      }
    }

    try {
      const extra2026 = await fetchForexFactoryEvents({ startYear: 2026, endYear: 2026 });
      if (Array.isArray(extra2026)) {
        for (const row of extra2026) {
          const norm = normalizeVerifiedRow(row);
          if (norm) {
            dedup.set(`${norm.time}-${norm.title.toLowerCase()}`, norm);
          }
        }
      }
    } catch (_) {}

    let events = Array.from(dedup.values()).sort((a, b) => a.time - b.time);

    const fromQ = req.query?.from ? Date.parse(`${req.query.from}T00:00:00+07:00`) / 1000 : null;
    const toQ = req.query?.to ? Date.parse(`${req.query.to}T23:59:59+07:00`) / 1000 : null;
    if (Number.isFinite(fromQ)) events = events.filter((e) => e.time >= fromQ);
    if (Number.isFinite(toQ)) events = events.filter((e) => e.time <= toQ);

    return res.status(200).json({
      ok: true,
      archiveTotal: baseRows.length,
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
