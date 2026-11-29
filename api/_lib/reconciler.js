function parseNum(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '-' || str.toLowerCase() === 'nan' || str.toLowerCase() === 'null') {
    return null;
  }
  const hasK = /k$/i.test(str);
  const hasM = /m$/i.test(str);
  const num = parseFloat(str.replace(/[%$,kKmM\s]/g, ''));
  if (Number.isNaN(num)) return null;
  return { num, hasK, hasM, str };
}

function sameMagnitude(aRaw, bRaw) {
  const a = parseNum(aRaw);
  const b = parseNum(bRaw);
  if (!a || !b) return false;

  let v1 = a.num;
  let v2 = b.num;

  // Normalisasi jika salah satu dalam satuan K (ribuan) dan lainnya angka penuh
  if (a.hasK && !b.hasK && Math.abs(v2) >= 1000) v2 = v2 / 1000;
  if (b.hasK && !a.hasK && Math.abs(v1) >= 1000) v1 = v1 / 1000;

  return Math.abs(v1 - v2) < 0.05;
}

function formatMatchingStyle(newRaw, templateRaw) {
  const parsedNew = parseNum(newRaw);
  if (!parsedNew) return templateRaw;

  const tpl = String(templateRaw || '').trim();
  let val = parsedNew.num;

  if (/k$/i.test(tpl)) {
    if (!parsedNew.hasK && Math.abs(val) >= 1000) val = val / 1000;
    const decMatch = tpl.match(/\.(\d+)k$/i);
    const decimals = decMatch ? decMatch[1].length : 0;
    return `${val.toFixed(decimals)}K`;
  }

  if (/%$/.test(tpl)) {
    const decMatch = tpl.match(/\.(\d+)%$/);
    const decimals = decMatch ? decMatch[1].length : 1;
    return `${val.toFixed(decimals)}%`;
  }

  return parsedNew.str;
}

// Tarik kalender mingguan resmi Forex Factory untuk akurasi 100% pada rilis terbaru
async function fetchForexFactoryCurrentWeek() {
  try {
    const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(3000)
    });
    if (!resp.ok) return [];
    const rows = await resp.json();
    if (!Array.isArray(rows)) return [];

    return rows
      .filter(r => r.country === 'USD')
      .map(r => {
        const title = (r.title || '').toLowerCase();
        let code = null;
        if (title.includes('non-farm employment change')) code = 'NFP';
        else if (title === 'cpi y/y') code = 'CPI';
        else if (title.includes('federal funds rate')) code = 'BUNGA';
        if (!code) return null;

        const dt = new Date(r.date);
        if (Number.isNaN(dt.getTime())) return null;
        const wib = new Date(dt.getTime() + 7 * 3600 * 1000);
        const year = wib.getUTCFullYear();
        const monthIndex = wib.getUTCMonth() + 1;

        return {
          key: `${year}-${String(monthIndex).padStart(2, '0')}_${code}`,
          previous: r.previous || null,
          forecast: r.forecast || null,
          actual: r.actual || null
        };
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

export async function reconcileMacroEvents(fxsEvents, tvEvents, endYear) {
  const tvMap = new Map();
  for (const ev of tvEvents) {
    const key = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}_${ev.code}`;
    if (!tvMap.has(key)) tvMap.set(key, ev);
  }

  const ffMap = new Map();
  const currentYear = new Date().getUTCFullYear();
  if (endYear >= currentYear - 1) {
    const ffRows = await fetchForexFactoryCurrentWeek();
    for (const row of ffRows) {
      ffMap.set(row.key, row);
    }
  }

  const reconciledFxs = fxsEvents.map(ev => {
    const key = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}_${ev.code}`;
    const updated = { ...ev };

    // 1. Jika ada kecocokan langsung dari feed mingguan resmi Forex Factory
    const ffMatch = ffMap.get(key);
    if (ffMatch) {
      if (ffMatch.previous) updated.previous = formatMatchingStyle(ffMatch.previous, updated.previous);
      if (ffMatch.forecast) updated.forecast = formatMatchingStyle(ffMatch.forecast, updated.forecast);
      if (ffMatch.actual) updated.actual = formatMatchingStyle(ffMatch.actual, updated.actual);
      return updated;
    }

    // 2. Sinkronkan angka SEBELUMNYA hasil revisi hari-H (seperti 199K -> 173K pada 5 Jan 2024)
    // Syarat: angka ACTUAL kedua sumber harus sama persis agar tahun lama (2015-2020) terlindung dari revisi tahunan TV
    const tvMatch = tvMap.get(key);
    if (tvMatch && tvMatch.previous && sameMagnitude(updated.actual, tvMatch.actual)) {
      if (!sameMagnitude(updated.previous, tvMatch.previous)) {
        updated.previous = formatMatchingStyle(tvMatch.previous, updated.previous);
      }
    }

    return updated;
  });

  return [...reconciledFxs, ...tvEvents];
}
