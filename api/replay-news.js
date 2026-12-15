import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const ID_MONTHS = {
  jan: 0, januari: 0, feb: 1, februari: 1, mar: 2, maret: 2,
  apr: 3, april: 3, mei: 4, may: 4, jun: 5, juni: 5,
  jul: 6, juli: 6, agu: 7, agustus: 7, aug: 7, sep: 8, september: 8,
  okt: 9, oktober: 9, oct: 9, nov: 10, november: 10, des: 11, desember: 11, dec: 11
};

function parseTimestampSec(ev) {
  const raw = ev.timestamp ?? ev.newsTime ?? ev.releaseTime ?? ev.eventTime ?? ev.iso ?? ev.datetime;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const p = Date.parse(raw.trim());
    if (Number.isFinite(p)) return Math.floor(p / 1000);
  }

  const dateStr = String(ev.date || ev.releaseDate || ev.day || '').trim();
  const timeMatch = String(ev.timeWib || ev.time || ev.wib || ev.hour || '20:30').match(/(\d{1,2}):(\d{2})/);
  const hh = timeMatch ? Number(timeMatch[1]) : 20;
  const mm = timeMatch ? Number(timeMatch[2]) : 30;

  if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
    return Math.floor((Date.UTC(y, m - 1, d, hh, mm) - 7 * 3600 * 1000) / 1000);
  }

  const dmyText = dateStr.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (dmyText) {
    const mon = ID_MONTHS[dmyText[2].toLowerCase()];
    if (mon !== undefined) {
      return Math.floor((Date.UTC(Number(dmyText[3]), mon, Number(dmyText[1]), hh, mm) - 7 * 3600 * 1000) / 1000);
    }
  }
  return 0;
}

function classifyMacroCategory(title) {
  const t = String(title || '').toLowerCase();
  if (/non-farm|nonfarm|\bnfp\b|employment change|payrolls/.test(t)) return 'NFP';
  if (/\bcpi\b|consumer price|inflasi/.test(t)) return 'CPI';
  if (/federal funds|fomc|interest rate|suku bunga|fed rate/.test(t)) return 'SUKU BUNGA';
  return null;
}

function flattenRecords(input, out = [], depth = 0) {
  if (!input || depth > 4) return out;
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item === 'object' && !Array.isArray(item)) out.push(item);
      else flattenRecords(item, out, depth + 1);
    }
    return out;
  }
  if (typeof input === 'object') {
    for (const val of Object.values(input)) {
      flattenRecords(val, out, depth + 1);
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    let rawJson = [];
    try {
      rawJson = require('./_data/ff-verified-2007-2025.json');
    } catch (_) {
      const mod = await import('./_data/ff-verified-2007-2025.js');
      rawJson = mod.default || mod.FF_VERIFIED_EVENTS || mod.events || [];
    }

    const records = flattenRecords(rawJson);
    const dedup = new Map();

    for (const ev of records) {
      const currency = String(ev.currency || ev.country || 'USD').toUpperCase();
      if (currency && currency !== 'USD' && currency !== 'US') continue;

      const title = ev.indicator ?? ev.event ?? ev.title ?? ev.newsName ?? ev.news ?? ev.name;
      const category = classifyMacroCategory(title);
      if (!category) continue;

      const time = parseTimestampSec(ev);
      if (!time) continue;

      const key = `${time}-${category}`;
      if (!dedup.has(key)) {
        dedup.set(key, {
          time,
          category,
          title: String(title).trim(),
          actual: ev.actualStr ?? ev.actual ?? '-',
          forecast: ev.forecastStr ?? ev.forecast ?? '-',
          previous: ev.previousStr ?? ev.previous ?? '-'
        });
      }
    }

    let events = Array.from(dedup.values()).sort((a, b) => a.time - b.time);

    const fromQ = req.query?.from ? Date.parse(`${req.query.from}T00:00:00Z`) / 1000 : null;
    const toQ = req.query?.to ? Date.parse(`${req.query.to}T23:59:59Z`) / 1000 : null;
    if (Number.isFinite(fromQ)) events = events.filter((e) => e.time >= fromQ);
    if (Number.isFinite(toQ)) events = events.filter((e) => e.time <= toQ);

    return res.status(200).json({
      ok: true,
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
