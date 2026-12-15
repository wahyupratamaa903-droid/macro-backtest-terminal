import fs from 'fs';

const RAW_ARCHIVE = JSON.parse(
  fs.readFileSync(new URL('./_data/ff-verified-2007-2025.json', import.meta.url), 'utf8')
);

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
  const raw = ev.timestamp ?? ev.newsTime ?? ev.releaseTime ?? ev.eventTime ?? ev.iso ?? ev.datetime ?? ev.ts ?? ev.unix;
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

  if (ev.year && ev.month && ev.day) {
    const { hh, mm, isWib } = parseTimeParts(ev.timeWib ?? ev.time ?? ev.wib ?? ev.hour);
    const tzOffsetMs = isWib ? 7 * 3600 * 1000 : -5 * 3600 * 1000;
    return Math.floor((Date.UTC(Number(ev.year), Number(ev.month) - 1, Number(ev.day), hh, mm) - tzOffsetMs) / 1000);
  }

  const dateStr = String(ev.date || ev.dateWib || ev.releaseDate || ev.day || ev.tanggal || fallbackDateKey || ev.time || '').trim();
  const { hh, mm, isWib } = parseTimeParts(ev.timeWib ?? ev.time ?? ev.wib ?? ev.hour);
  const tzOffsetMs = isWib ? 7 * 3600 * 1000 : -5 * 3600 * 1000;

  const ymd = dateStr.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    return Math.floor((Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), hh, mm) - tzOffsetMs) / 1000);
  }

  const mdyNum = dateStr.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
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

function collectAllObjects(node, out = [], inheritedKey = '', depth = 0) {
  if (!node || depth > 7) return out;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectAllObjects(item, out, inheritedKey, depth + 1);
    }
    return out;
  }
  if (typeof node === 'object') {
    out.push({ ...node, _parentKey: inheritedKey });
    for (const [k, val] of Object.entries(node)) {
      if (val && typeof val === 'object') {
        const nextKey = /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(k) ? k : inheritedKey;
        collectAllObjects(val, out, nextKey, depth + 1);
      }
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    const records = collectAllObjects(RAW_ARCHIVE);
    const dedup = new Map();

    for (const ev of records) {
      const currency = String(ev.currency || ev.country || 'USD').trim().toUpperCase();
      if (currency && !['USD', 'US', 'USA', 'UNITED STATES', 'AMERIKA SERIKAT'].includes(currency)) continue;

      const title = ev.indicator ?? ev.event ?? ev.title ?? ev.newsName ?? ev.news ?? ev.name;
      if (typeof title !== 'string') continue;

      const category = classifyMacroCategory(title);
      if (!category) continue;

      const time = parseTimestampSec(ev, ev._parentKey);
      if (!time) continue;

      const key = `${time}-${title.trim().toLowerCase()}`;
      if (!dedup.has(key)) {
        const rawImp = String(ev.impact || 'HIGH').toUpperCase();
        const impact = rawImp.includes('LOW') ? 'LOW' : rawImp.includes('MED') ? 'MEDIUM' : 'HIGH';
        dedup.set(key, {
          time,
          category,
          impact,
          title: title.trim(),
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
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
