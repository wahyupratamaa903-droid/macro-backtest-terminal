import { fetchForexFactoryEvents } from './_lib/forexfactory-archive.js';
import { fetchFxStreetYear } from './_lib/fxstreet.js';
import { fetchTradingViewYear } from './_lib/tradingview.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');

  const startYear = Math.max(2008, parseInt(req.query.startYear || '2015', 10));
  const endYear = Math.min(2030, parseInt(req.query.endYear || '2020', 10));
  const indicator = (req.query.indicator || 'ALL').toString().toUpperCase();

  try {
    const years = [];
    for (let y = startYear; y <= endYear; y++) years.push(y);

    // Tarik 3 sumber secara paralel:
    // 1. Forex Factory Archive & Weekly Feed (Akurasi 100% angka & revisi hari-H)
    // 2. FXStreet Institutional Calendar (Melengkapi Mei 2025 - 2026+ & FOMC Forecast)
    // 3. TradingView Economic Calendar (Cadangan)
    const [ffSettled, fxsSettled, tvSettled] = await Promise.allSettled([
      fetchForexFactoryEvents(startYear, endYear),
      Promise.allSettled(years.map(y => fetchFxStreetYear(y))),
      Promise.allSettled(years.map(y => fetchTradingViewYear(y)))
    ]);

    const ffEvents = ffSettled.status === 'fulfilled' ? ffSettled.value : [];
    const fxsEvents = fxsSettled.status === 'fulfilled'
      ? fxsSettled.value.filter(r => r.status === 'fulfilled').flatMap(r => r.value)
      : [];
    const tvEvents = tvSettled.status === 'fulfilled'
      ? tvSettled.value.filter(r => r.status === 'fulfilled').flatMap(r => r.value)
      : [];

    // Urutan prioritas: Forex Factory -> FXStreet -> TradingView
    const combined = [...ffEvents, ...fxsEvents, ...tvEvents];
    if (combined.length === 0) {
      throw new Error('Tidak ada data yang berhasil ditarik dari seluruh sumber kalender');
    }

    const coreSet = new Set(['NFP', 'CPI', 'BUNGA']);
    let filtered = combined.filter(ev => {
      if (indicator === 'ALL') return coreSet.has(ev.code);
      return ev.code === indicator;
    });

    // Deduplikasi per (Tahun + Bulan + Kode Berita) -> Forex Factory selalu menang jika tersedia
    const seen = new Set();
    filtered = filtered.filter(ev => {
      const key = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}_${ev.code}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    filtered.sort((a, b) => {
      if (a.year !== b.year) return a.year - b.year;
      if (a.monthIndex !== b.monthIndex) return a.monthIndex - b.monthIndex;
      if (a.day !== b.day) return a.day - b.day;
      return (a.timeWIB || '').localeCompare(b.timeWIB || '');
    });

    const usedSource = ffEvents.length > 0
      ? 'Forex Factory Verified Archive + FXStreet Institutional Calendar'
      : fxsEvents.length > 0
        ? 'FXStreet Institutional Calendar (+ TradingView Backup)'
        : 'TradingView Economic Calendar API';

    return res.status(200).json({
      ok: true,
      source: usedSource,
      timezone: 'Asia/Jakarta (WIB / UTC+7)',
      startYear,
      endYear,
      indicator,
      count: filtered.length,
      events: filtered
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}
