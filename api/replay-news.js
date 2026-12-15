import fs from 'fs';
import * as ffArchive from './_lib/forexfactory-archive.js';

const RAW_JSON = JSON.parse(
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

function parseDateToUnix(dateVal, timeVal = '') {
  if (typeof dateVal === 'number' && Number.isFinite(dateVal) && dateVal > 1e8) {
    return dateVal > 1e11 ? Math.floor(dateVal / 1000) : Math.floor(dateVal);
  }
  const s = String(dateVal || '').trim();
  if (!s) return 0;

  if (/^\d{9,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }

  // Jika ISO lengkap dengan waktu
  if (/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    const withTz = /([+-]\d{2}:?\d{2}|Z)$/i.test(s) ? s.replace(' ', 'T') : s.replace(' ', 'T') + '+07:00';
    const p = Date.parse(withTz);
    if (Number.isFinite(p)) return Math.floor(p / 1000);
  }

  const { hh, mm, isWib } = parseTimeParts(timeVal || s);
  const tzOffsetMs = isWib ? 7 * 3600 * 1000 : -5 * 3600 * 1000;

  const ymd = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    return Math.floor((Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), hh, mm) - tzOffsetMs) / 1000);
  }

  const mdyNum = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (mdyNum) {
    const a = Number(mdyNum[1]);
    const b = Number(mdyNum[2]);
    const y = Number(mdyNum[3]);
    let month = a - 1;
    let day = b;
    if (a > 12) { day = a; month = b - 1; }
    return Math.floor((Date.UTC(y, month, day, hh, mm) - tzOffsetMs) / 1000);
  }

  const dmyText = s.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (dmyText) {
    const mon = MONTHS_MAP[dmyText[2].toLowerCase()];
    if (mon !== undefined) {
      return Math.floor((Date.UTC(Number(dmyText[3]), mon, Number(dmyText[1]), hh, mm) - tzOffsetMs) / 1000);
    }
  }

  const mdyText = s.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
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

function extractFlexibleRecord(item, parentDate = '') {
  // Dukungan baris array tuple: [date, time, currency, impact, title, actual, forecast, previous] atau variasi urutan
  if (Array.isArray(item)) {
    let dateStr = parentDate;
    let timeStr = '';
    let titleStr = '';
    const nums = [];
    for (const cell of item) {
      const str = String(cell ?? '').trim();
      if (!str) continue;
      if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}/.test(str)) {
        dateStr = str;
      } else if (/^\d{1,2}:\d{2}(\s*(am|pm))?$/i.test(str)) {
        timeStr = str;
      } else if (classifyMacroCategory(str)) {
        titleStr = str;
      } else if (/^[-+]?\d+(\.\d+)?[%KMBT]?$/.test(str) || str === '-') {
        nums.push(str);
      }
    }
    if (!titleStr) return null;
    const category = classifyMacroCategory(titleStr);
    const time = parseDateToUnix(dateStr, timeStr);
    if (!time) return null;
    return {
      time,
      category,
      impact: 'HIGH',
      title: titleStr,
      actual: nums[0] ?? '-',
      forecast: nums[1] ?? '-',
      previous: nums[2] ?? '-',
      country: 'Amerika Serikat'
    };
  }

  if (!item || typeof item !== 'object') return null;

  // Dukungan berbagai nama properti panjang maupun singkat (e, title, indicator, d, date, dll.)
  const title =
    item.indicator ?? item.event ?? item.title ?? item.newsName ?? item.news ??
    item.name ?? item.e ?? item.n ?? item.label;
  if (typeof title !== 'string') return null;

  const category = classifyMacroCategory(title);
  if (!category) return null;

  const currency = String(item.currency ?? item.ccy ?? item.c ?? item.country ?? 'USD').trim().toUpperCase();
  if (currency && !['USD', 'US', 'USA', 'UNITED STATES', 'AMERIKA SERIKAT'].includes(currency)) return null;

  const rawDate =
    item.timestamp ?? item.newsTime ?? item.releaseTime ?? item.eventTime ??
    item.date ?? item.dateWib ?? item.releaseDate ?? item.d ?? item.t ?? parentDate;
  const rawTime = item.timeWib ?? item.time ?? item.wib ?? item.hour ?? item.jam ?? '';
  const time = parseDateToUnix(rawDate, rawTime);
  if (!time) return null;

  const rawImp = String(item.impact ?? item.imp ?? item.i ?? 'HIGH').toUpperCase();
  const impact = rawImp.includes('LOW') ? 'LOW' : rawImp.includes('MED') ? 'MEDIUM' : 'HIGH';

  return {
    time,
    category,
    impact,
    title: title.trim(),
    actual: item.actualStr ?? item.actual ?? item.act ?? item.a ?? '-',
    forecast: item.forecastStr ?? item.forecast ?? item.consensus ?? item.fc ?? item.f ?? '-',
    previous: item.previousStr ?? item.previous ?? item.prev ?? item.p ?? '-',
    country: 'Amerika Serikat'
  };
}

function walkAndExtract(node, out = [], parentDate = '', depth = 0) {
  if (!node || depth > 7) return out;
  if (Array.isArray(node)) {
    const rec = extractFlexibleRecord(node, parentDate);
    if (rec) {
      out.push(rec);
      return out;
    }
    for (const el of node) {
      walkAndExtract(el, out, parentDate, depth + 1);
    }
    return out;
  }
  if (typeof node === 'object') {
    const rec = extractFlexibleRecord(node, parentDate);
    if (rec) out.push(rec);
    for (const [k, val] of Object.entries(node)) {
      if (val && typeof val === 'object') {
        const nextDate = /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(k) ? k : parentDate;
        walkAndExtract(val, out, nextDate, depth + 1);
      }
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');

  try {
    const collected = [];

    // 1. Panggil fungsi dari api/_lib/forexfactory-archive.js jika tersedia
    for (const fn of Object.values(ffArchive)) {
      if (typeof fn === 'function') {
        try {
          const r = await fn({ startYear: 2007, endYear: 2026, from: '2007-01-01', to: '2026-12-31' });
          if (r) walkAndExtract(r, collected);
        } catch (_) {}
      } else if (fn && typeof fn === 'object') {
        walkAndExtract(fn, collected);
      }
    }

    // 2. Ekstrak langsung dari RAW_JSON
    walkAndExtract(RAW_JSON, collected);

    const dedup = new Map();
    for (const ev of collected) {
      const key = `${ev.time}-${ev.title.toLowerCase()}`;
      if (!dedup.has(key)) dedup.set(key, ev);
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
