import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

function parseTimestampSec(ev) {
  const raw = ev.timestamp ?? ev.newsTime ?? ev.releaseTime ?? ev.eventTime ?? ev.iso ?? ev.datetime;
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

  const dateStr = String(ev.date || ev.releaseDate || ev.day || ev.time || '').trim();
  const { hh, mm, isWib } = parseTimeParts(ev.timeWib ?? ev.time ?? ev.wib ?? ev.hour);
  const tzOffsetMs = isWib ? 7 * 3600 * 1000 : -5 * 3600 * 1000;

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const ymd = dateStr.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    return Math.floor((Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), hh, mm) - tzOffsetMs) / 1000);
  }

  // MM-DD-YYYY or DD-MM-YYYY (Forex Factory format)
  const mdyNum = dateStr.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (mdyNum) {
    let a = Number(mdyNum[1]);
    let b = Number(mdyNum[2]);
    const y = Number(mdyNum[3]);
    let month = a - 1;
    let day = b;
    if (a > 12) { day = a; month = b - 1; }
    return Math.floor((Date.UTC(y, month, day, hh, mm) - tzOffsetMs) / 1000);
  }

  // DD MMM YYYY
  const dmyText = dateStr.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (dmyText) {
    const mon = MONTHS_MAP[dmyText[2].toLowerCase()];
    if (mon !== undefined) {
      return Math.floor((Date.UTC(Number(dmyText[3]), mon, Number(dmyText[1]), hh, mm) - tzOffsetMs) / 1000);
    }
  }

  // MMM DD, YYYY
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
  if (/non-farm|nonfarm|\bnfp\b|employment change|payrolls/.test(t)) return 'NFP';
  if (/\bcpi\b|consumer price|inflasi/.test(t)) return 'CPI';
  if (/federal funds|fomc|interest rate|suku bunga|fed rate|monetary policy/.test(t)) return 'SUKU BUNGA';
  return null;
}

function flattenRecords(input, out = [], depth = 0) {
  if (!input || depth > 5) return out;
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

function loadVerifiedNewsRaw() {
  // Static URL reference so Vercel bundles api/_data/ff-verified-2007-2025.json
  try {
    const directUrl = new URL('./_data/ff-verified-2007-2025.json', import.meta.url);
    return JSON.parse(fs.readFileSync(directUrl, 'utf8'));
  } catch (_) {}

  const candidateDirs = [
    path.join(__dirname, '_data'),
    path.join(process.cwd(), 'api', '_data'),
    path.join(process.cwd(), 'data')
  ];

  for (const dir of candidateDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir).filter((f) => /ff|verified|news|macro|calendar/i.test(f));
      for (const file of files) {
        const full = path.join(dir, file);
        if (file.endsWith('.json')) {
          return JSON.parse(fs.readFileSync(full, 'utf8'));
        }
        if (file.endsWith('.js') || file.endsWith('.cjs')) {
          return require(full);
        }
      }
    } catch (_) {}
  }
  return [];
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    const rawJson = loadVerifiedNewsRaw();
    const records = flattenRecords(rawJson);
    const dedup = new Map();

    for (const ev of records) {
      const currency = String(ev.currency || ev.country || 'USD').toUpperCase();
      if (currency && currency !== 'USD' && currency !== 'US' && currency !== 'UNITED STATES') continue;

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

    const fromQ = req.query?.from ? Date.parse(`${req.query.from}T00:00:00+07:00`) / 1000 : null;
    const toQ = req.query?.to ? Date.parse(`${req.query.to}T23:59:59+07:00`) / 1000 : null;
    if (Number.isFinite(fromQ)) events = events.filter((e) => e.time >= fromQ);
    if (Number.isFinite(toQ)) events = events.filter((e) => e.time <= toQ);

    return res.status(200).json({
      ok: true,
      rawCount: records.length,
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
