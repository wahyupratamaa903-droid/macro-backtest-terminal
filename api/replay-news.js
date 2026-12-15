import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const MONTHS_MAP = {
  jan: 0, januari: 0, january: 0,
  feb: 1, februari: 1, february: 1,
  mar: 2, maret: 2, march: 2,
  apr: 3, april: 3,
  mei: 4, may: 4,
  jun: 5, juni: 5, june: 5,
  jul: 6, juli: 6, july: 6,
  agu: 7, agustus: 7, aug: 7, august: 7,
  sep: 8, september: 8,
  okt: 9, oktober: 9, oct: 9, october: 9,
  nov: 10, november: 10,
  des: 11, desember: 11, dec: 11, december: 11
};

function parseTimeParts(rawTime) {
  const s = String(rawTime || '').trim().toLowerCase();
  const m = s.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/);
  if (!m) return { hh: 20, mm: 30, isWib: true };
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ampm = m[3];
  if (ampm === 'pm' && hh < 12) hh += 12;
  if (ampm === 'am' && hh === 12) hh = 0;
  return { hh, mm, isWib: !ampm };
}

function parseTimestampSec(ev, fallbackDateKey = '') {
  const raw = ev.timestamp ?? ev.newsTime ?? ev.releaseTime ?? ev.eventTime ?? ev.iso ?? ev.datetime ?? ev.ts;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1e8) {
    return raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const num = Number(raw.trim());
    if (Number.isFinite(num) && num > 1e8) {
      return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
    }
    const p = Date.parse(raw.trim());
    if (Number.isFinite(p)) return Math.floor(p / 1000);
  }

  const dateStr = String(ev.date || ev.releaseDate || ev.day || fallbackDateKey || ev.time || '').trim();
  const { hh, mm, isWib } = parseTimeParts(ev.timeWib ?? ev.time ?? ev.wib ?? ev.hour);
  const tzOffsetMs = isWib ? 7 * 3600 * 1000 : -5 * 3600 * 1000;

  const ymd = dateStr.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    return Math.floor((Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), hh, mm) - tzOffsetMs) / 1000);
  }

  const mdyNum = dateStr.match(/(\d{1,2})[-/.](d{1,2})[-/.](\d{4})/);
  if (mdyNum) {
    const a = Number(mdyNum[1]);
    const b = Number(mdyNum[2]);
    const y = Number(mdyNum[3]);
    let month = a - 1;
    let day = b;
    if (a > 12) { day = a; month = b - 1; }
    return Math.floor((Date.UTC(y, month, day, hh, mm) - tzOffsetMs) / 1000);
  }

  const dmyText = dateStr.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (dmyText) {
    const mon = MONTHS_MAP[dmyText[2].toLowerCase()];
    if (mon !== undefined) {
      return Math.floor((Date.UTC(Number(dmyText[3]), mon, Number(dmyText[1]), hh, mm) - tzOffsetMs) / 1000);
    }
  }

  const mdyText = dateStr.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (mdyText) {
    const mon = MONTHS_MAP[mdyText[1].toLowerCase()];
    if (mon !== undefined) {
      return Math.floor((Date.UTC(Number(mdyText[3]), mon, Number(mdyText[2]), hh, mm) - tzOffsetMs) / 1000);
    }
  }

  return 0;
}

function classifyMacroCategory(title) {
  const t = String(title || '').toLowerCase();
  if (/non-farm|nonfarm|\bnfp\b|employment change|payrolls|tenaga kerja/.test(t)) return 'NFP';
  if (/\bcpi\b|consumer price|inflasi|indeks harga konsumen/.test(t)) return 'CPI';
  if (/federal funds|fomc|interest rate|suku bunga|fed rate|monetary policy|keterangan pers fed/.test(t)) return 'SUKU BUNGA';
  return null;
}

function isEventLike(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  return Boolean(
    obj.indicator ?? obj.event ?? obj.title ?? obj.newsName ?? obj.news ?? obj.name ??
    obj.actual ?? obj.actualStr ?? obj.forecast ?? obj.forecastStr
  );
}

function flattenRecords(input, out = [], inheritedKey = '', depth = 0) {
  if (!input || depth > 6) return out;
  if (Array.isArray(input)) {
    for (const item of input) {
      if (isEventLike(item)) out.push({ ...item, _parentKey: inheritedKey });
      else flattenRecords(item, out, inheritedKey, depth + 1);
    }
    return out;
  }
  if (typeof input === 'object') {
    if (isEventLike(input)) {
      out.push({ ...input, _parentKey: inheritedKey });
      return out;
    }
    for (const [k, val] of Object.entries(input)) {
      const nextKey = /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(k) ? k : inheritedKey;
      flattenRecords(val, out, nextKey, depth + 1);
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    const sources = [];
    const loadedFiles = [];
    const loadErrors = [];
  try { const m0 = require("./_data/ff-verified-2007-2025.js"); sources.push(m0.default || m0); loadedFiles.push("./_data/ff-verified-2007-2025.js"); } catch (e) { loadErrors.push("./_data/ff-verified-2007-2025.js" + ': ' + e.message); }
  try { const m1 = require("./_data/ff-verified-2007-2025.json"); sources.push(m1.default || m1); loadedFiles.push("./_data/ff-verified-2007-2025.json"); } catch (e) { loadErrors.push("./_data/ff-verified-2007-2025.json" + ': ' + e.message); }
  try { const m2 = require("./history.js"); sources.push(m2.default || m2); loadedFiles.push("./history.js"); } catch (e) { loadErrors.push("./history.js" + ': ' + e.message); }
  try { const m3 = require("../js/modules/news-archive.js"); sources.push(m3.default || m3); loadedFiles.push("../js/modules/news-archive.js"); } catch (e) { loadErrors.push("../js/modules/news-archive.js" + ': ' + e.message); }
  try { const m4 = require("../scripts/news-lock.json"); sources.push(m4.default || m4); loadedFiles.push("../scripts/news-lock.json"); } catch (e) { loadErrors.push("../scripts/news-lock.json" + ': ' + e.message); }

    const records = flattenRecords(sources);
    const dedup = new Map();

    for (const ev of records) {
      const currency = String(ev.currency || ev.country || 'USD').toUpperCase();
      if (currency && !['USD', 'US', 'USA', 'UNITED STATES', 'AMERIKA SERIKAT'].includes(currency)) continue;

      const title = ev.indicator ?? ev.event ?? ev.title ?? ev.newsName ?? ev.news ?? ev.name;
      const category = classifyMacroCategory(title);
      if (!category) continue;

      const time = parseTimestampSec(ev, ev._parentKey);
      if (!time) continue;

      const key = `${time}-${String(title).trim().toLowerCase()}`;
      if (!dedup.has(key)) {
        const rawImp = String(ev.impact || 'HIGH').toUpperCase();
        const impact = rawImp.includes('LOW') ? 'LOW' : rawImp.includes('MED') ? 'MEDIUM' : 'HIGH';
        dedup.set(key, {
          time,
          category,
          impact,
          title: String(title).trim(),
          actual: ev.actualStr ?? ev.actual ?? '-',
          forecast: ev.forecastStr ?? ev.forecast ?? ev.consensus ?? '-',
          previous: ev.previousStr ?? ev.previous ?? '-',
          country: 'Amerika Serikat'
        });
      }
    }

    let events = Array.from(dedup.values()).sort((a, b) => a.time - b.time);

    const fromQ = req.query?.from ? Date.parse(`${req.query.from}T00:00:00+07:00`) / 1000 : null;
    const toQ = req.query?.to ? Date.parse(`${req.query.to}T23:59:59+07:00`) / 1000 : null;
    if (Number.isFinite(fromQ)) events = events.filter((e) => e.time >= fromQ);
    if (Number.isFinite(toQ)) events = events.filter((e) => e.time <= toQ);

    return res.status(200).json({
      ok: true,
      loadedFiles,
      loadErrors,
      rawCount: records.length,
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
