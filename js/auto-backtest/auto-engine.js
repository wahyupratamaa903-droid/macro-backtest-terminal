
// === AUTOMATED BACKTEST ENGINE (FULL H4 CANDLE SYNC & 2010-2026 AUTO-LOADER) ===
(function () {
  if (window.__xauAutoReplayEngineLoaded) return;
  window.__xauAutoReplayEngineLoaded = true;

  const hookState = {
    chart: null,
    candleSeries: null,
    candlesMap: new Map(), // key: timestampSec (sesuai axis chart), val: { time, open, high, low, close, isWibShifted }
    newsMap: new Map(),    // key: unique event id/key, val: event object
    chartIsWibShifted: null,
    priceLines: [],
    trades: [],
    activeTradeIdx: -1,
    autoPlayTimer: null,
    isAutoPlaying: false,
    isLoadingData: false
  };

  function normSec(raw) {
    if (raw === null || raw === undefined || raw === '') return 0;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }

  function detectWibShiftFromSec(sec) {
    // Candle H4 XAUUSD di terminal ini pada WIB buka jam 01, 05, 09, 13, 17, 21 (mod 4 == 1)
    // Sedangkan pada UTC buka jam 18, 22, 02, 06, 10, 14 (mod 4 == 2)
    const hr = new Date(sec * 1000).getUTCHours();
    if (hr % 4 === 1) return true;
    if (hr % 4 === 2) return false;
    return null;
  }

  function ingestCandlesArray(arr, sourceHint = '') {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    let added = 0;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (!item) continue;

      let t = 0;
      let o = NaN, h = NaN, l = NaN, c = NaN;
      let shifted = null;

      if (Array.isArray(item) && item.length >= 5) {
        const rawSec = normSec(item[0]);
        // Arsip statis [openSecUTC, o, h, l, c] -> samakan dengan axis chart jika chart memakai WIB-shifted
        const useWib = hookState.chartIsWibShifted !== false;
        t = useWib ? rawSec + 7 * 3600 : rawSec;
        shifted = useWib;
        o = Number(item[1]);
        h = Number(item[2]);
        l = Number(item[3]);
        c = Number(item[4]);
      } else if (typeof item === 'object') {
        o = Number(item.open ?? item.o);
        h = Number(item.high ?? item.h);
        l = Number(item.low ?? item.l);
        c = Number(item.close ?? item.c);

        if (item.timeWibSec !== undefined && item.timeWibSec !== null) {
          t = normSec(item.timeWibSec);
          shifted = true;
        } else if (item.time !== undefined && item.time !== null) {
          t = normSec(item.time);
          shifted = detectWibShiftFromSec(t);
        } else if (item.openTime !== undefined && item.openTime !== null) {
          const utcSec = normSec(item.openTime);
          const useWib = hookState.chartIsWibShifted !== false;
          t = useWib ? utcSec + 7 * 3600 : utcSec;
          shifted = useWib;
        } else if (item.timestamp !== undefined) {
          t = normSec(item.timestamp);
          shifted = detectWibShiftFromSec(t);
        }
      }

      if (t > 1200000000 && Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c)) {
        if (hookState.chartIsWibShifted === null && shifted !== null) {
          hookState.chartIsWibShifted = shifted;
        }
        hookState.candlesMap.set(t, { time: t, open: o, high: h, low: l, close: c });
        added++;
      }
    }
    if (added > 0) updateDetectedDataBadge();
    return added;
  }

  function ingestNewsArray(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    let added = 0;
    for (let i = 0; i < arr.length; i++) {
      const ev = arr[i];
      if (!ev || typeof ev !== 'object') continue;
      const title = String(ev.event || ev.title || ev.code || '');
      const dateStr = String(ev.dateISO || ev.date || '');
      if (!title && !dateStr) continue;
      const key = ev.id || `${dateStr}_${ev.timeWIB || ''}_${ev.code || title}`;
      hookState.newsMap.set(key, ev);
      added++;
    }
    if (added > 0) updateDetectedDataBadge();
    return added;
  }

  function inspectAndIngestPayload(payload, urlStr = '') {
    if (!payload) return;
    const candidates = [];
    if (Array.isArray(payload)) {
      candidates.push(payload);
    } else if (typeof payload === 'object') {
      for (const k of Object.keys(payload)) {
        if (Array.isArray(payload[k]) && payload[k].length > 0) {
          candidates.push(payload[k]);
        }
      }
    }

    for (const arr of candidates) {
      const first = arr[0];
      if (Array.isArray(first) && first.length >= 5 && Number(first[0]) > 1200000000) {
        ingestCandlesArray(arr, urlStr);
      } else if (first && typeof first === 'object') {
        if (('open' in first && 'high' in first && 'low' in first && 'close' in first) || ('o' in first && 'c' in first)) {
          ingestCandlesArray(arr, urlStr);
        } else if ('actual' in first || 'actualNum' in first || 'dateISO' in first || 'timeWIB' in first || 'code' in first) {
          ingestNewsArray(arr);
        }
      }
    }
  }

  // A. Hook LightweightCharts sejak awal (mendukung v4 addCandlestickSeries & v5 addSeries)
  function wrapChartLib(lib) {
    if (!lib || lib.__autoBtHooked || typeof lib.createChart !== 'function') return lib;
    lib.__autoBtHooked = true;
    const origCreateChart = lib.createChart.bind(lib);

    lib.createChart = function (container, options) {
      const chart = origCreateChart(container, options);
      if (container && (!container.id || !container.id.startsWith('auto-eq-'))) {
        hookState.chart = chart;

        const wrapSeries = (series) => {
          if (!series || series.__autoBtSeriesWrapped) return series;
          series.__autoBtSeriesWrapped = true;
          hookState.candleSeries = series;
          if (typeof series.setData === 'function') {
            const origSetData = series.setData.bind(series);
            series.setData = function (data) {
              if (Array.isArray(data) && data.length > 0) {
                const sample = data[0];
                if (sample && sample.time) {
                  const s = detectWibShiftFromSec(normSec(sample.time));
                  if (s !== null) hookState.chartIsWibShifted = s;
                }
                ingestCandlesArray(data, 'chart.setData');
              }
              return origSetData(data);
            };
          }
          if (typeof series.update === 'function') {
            const origUpdate = series.update.bind(series);
            series.update = function (bar) {
              if (bar && bar.time !== undefined) {
                ingestCandlesArray([bar], 'chart.update');
              }
              return origUpdate(bar);
            };
          }
          return series;
        };

        if (typeof chart.addCandlestickSeries === 'function') {
          const origAddCandle = chart.addCandlestickSeries.bind(chart);
          chart.addCandlestickSeries = function (opts) {
            return wrapSeries(origAddCandle(opts));
          };
        }
        if (typeof chart.addSeries === 'function') {
          const origAddSeries = chart.addSeries.bind(chart);
          chart.addSeries = function (seriesType, opts) {
            const s = origAddSeries(seriesType, opts);
            const typeName = String(seriesType?.name || seriesType || '').toLowerCase();
            if (!hookState.candleSeries || typeName.includes('candlestick')) {
              return wrapSeries(s);
            }
            return s;
          };
        }
      }
      return chart;
    };
    return lib;
  }

  if (window.LightweightCharts) {
    wrapChartLib(window.LightweightCharts);
  } else {
    let _lwc = undefined;
    try {
      Object.defineProperty(window, 'LightweightCharts', {
        configurable: true,
        enumerable: true,
        get() { return _lwc; },
        set(val) { _lwc = wrapChartLib(val); }
      });
    } catch (_) {
      setInterval(() => { if (window.LightweightCharts) wrapChartLib(window.LightweightCharts); }, 100);
    }
  }

  // B. Hook universal window.fetch untuk menangkap semua candle & berita yang dimuat halaman
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    const resp = await origFetch(input, init);
    if (urlStr.includes('/api/') || urlStr.includes('.json')) {
      try {
        const cloned = resp.clone();
        const payload = await cloned.json();
        inspectAndIngestPayload(payload, urlStr);
      } catch (_) {}
    }
    return resp;
  };

  function getSortedCandles() {
    return Array.from(hookState.candlesMap.values()).sort((a, b) => a.time - b.time);
  }

  function getAllNews() {
    return Array.from(hookState.newsMap.values());
  }

  function getRangeYearsFromUI() {
    const preset = document.getElementById('auto-bt-period')?.value || 'ACTIVE';
    if (preset === '2020') return { startYear: 2020, endYear: 2020, label: '2020' };
    if (preset === '2020_2026') return { startYear: 2020, endYear: 2026, label: '2020–2026' };
    if (preset === '2010_2019') return { startYear: 2010, endYear: 2019, label: '2010–2019' };
    if (preset === '2010_2026') return { startYear: 2010, endYear: 2026, label: '2010–2026' };

    // ACTIVE: baca dropdown rentang periode Market Replay di bagian atas jika ada
    const selects = Array.from(document.querySelectorAll('select'));
    for (const sel of selects) {
      if (sel.id && sel.id.startsWith('auto-bt-')) continue;
      const txt = sel.options?.[sel.selectedIndex]?.text || sel.value || '';
      const yrs = txt.match(/20\d{2}/g);
      if (yrs && yrs.length >= 1) {
        const s = Number(yrs[0]);
        const e = Number(yrs[yrs.length - 1]);
        if (s >= 2010 && e <= 2026) {
          return { startYear: Math.min(s, e), endYear: Math.max(s, e), label: `${Math.min(s, e)}–${Math.max(s, e)}` };
        }
      }
    }
    return { startYear: 2010, endYear: 2026, label: '2010–2026' };
  }

  // C. Auto-loader jika candle untuk rentang tahun yang diminta belum lengkap di memori
  async function ensureDataLoaded(startYear, endYear) {
    const statusEl = document.getElementById('auto-bt-data-status');
    const needMinSec = Math.floor(Date.UTC(startYear, 0, 15) / 1000);
    const needMaxSec = Math.floor(Date.UTC(endYear, 11, 15) / 1000);

    const existing = getSortedCandles();
    const hasStart = existing.some((c) => c.time <= needMinSec + 15 * 86400 && c.time >= needMinSec - 45 * 86400);
    const hasEnd = existing.some((c) => c.time >= needMaxSec - 45 * 86400);

    if (!hasStart || !hasEnd || existing.length < 100) {
      hookState.isLoadingData = true;
      if (statusEl) {
        statusEl.textContent = `⏳ Mengunduh candle H4 & berita terverifikasi untuk periode ${startYear}–${endYear}...`;
      }

      const urlsToTry = [
        `/api/backtest-prices?startYear=${startYear}&endYear=${endYear}&timeframe=H4`,
        `/api/backtest-prices?from=${startYear}-01-01&to=${endYear}-12-31&timeframe=H4`
      ];

      if (startYear <= 2019) {
        urlsToTry.push('/data/xauusd-h4-2010-2019.json');
      }

      for (const u of urlsToTry) {
        try {
          const r = await origFetch(u);
          if (r.ok) {
            const j = await r.json();
            inspectAndIngestPayload(j, u);
          }
        } catch (_) {}
      }

      // Pastikan berita untuk rentang tahun tersebut juga terisi
      if (getAllNews().length < 50) {
        try {
          const rn = await origFetch(`/api/replay-news?startYear=${startYear}&endYear=${endYear}`);
          if (rn.ok) {
            const jn = await rn.json();
            inspectAndIngestPayload(jn, '/api/replay-news');
          }
        } catch (_) {}
      }

      hookState.isLoadingData = false;
      updateDetectedDataBadge();
    }
  }

  function fmtWib(sec) {
    if (!sec || !Number.isFinite(Number(sec))) return '-';
    // Jika chart memakai WIB-shifted epoch, tampilkan langsung tanpa +7h ganda
    const offset = hookState.chartIsWibShifted === false ? 7 * 3600 : 0;
    const d = new Date((Number(sec) + offset) * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`;
  }

  function parseEventTimeSec(ev) {
    if (!ev) return 0;
    const useWibShifted = hookState.chartIsWibShifted !== false;

    const dateStr = String(ev.dateISO || ev.date || '').trim();
    const timeStr = String(ev.timeWIB || ev.wib || '20:30').replace(/\s*WIB/i, '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const hhmm = /^\d{1,2}:\d{2}$/.test(timeStr) ? timeStr.padStart(5, '0') : '20:30';
      const tz = useWibShifted ? 'Z' : '+07:00';
      const ms = Date.parse(`${dateStr}T${hhmm}:00${tz}`);
      if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
    }

    const raw = ev.timeSec ?? ev.timestampSec ?? ev.newsCandleTimeSec ?? ev.timestamp ?? ev.time;
    const sec = normSec(raw);
    if (sec > 0) {
      return useWibShifted ? sec + 7 * 3600 : sec;
    }
    return 0;
  }

  function parseNum(v) {
    if (v === null || v === undefined || v === '') return NaN;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const cleaned = String(v).replace(/[%KMB,\s]/gi, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : NaN;
  }

  function classifyEventCode(ev) {
    const raw = `${ev.code || ''} ${ev.indicator || ''} ${ev.event || ''} ${ev.title || ''}`.toUpperCase();
    if (raw.includes('NFP') || raw.includes('NON-FARM') || raw.includes('NONFARM')) return 'NFP';
    if (raw.includes('CPI') || raw.includes('CONSUMER PRICE')) return 'CPI';
    if (raw.includes('FOMC') || raw.includes('FEDERAL FUNDS') || raw.includes('RATE') || raw.includes('BUNGA')) return 'FOMC';
    return 'OTHER';
  }

  function updateDetectedDataBadge() {
    const el = document.getElementById('auto-bt-data-status');
    if (!el || hookState.isLoadingData) return;
    const cList = getSortedCandles();
    const nList = getAllNews();
    if (cList.length > 0) {
      const y1 = new Date(cList[0].time * 1000).getUTCFullYear();
      const y2 = new Date(cList[cList.length - 1].time * 1000).getUTCFullYear();
      el.textContent = `✅ Sinkron Data Penuh: ${cList.length.toLocaleString()} candle H4 (${y1}–${y2}) • ${nList.length} rilis berita terdeteksi`;
      el.style.color = '#4ade80';
    } else {
      el.textContent = `⏳ Menunggu sinkronisasi candle H4 (${nList.length} berita siap)...`;
      el.style.color = '#38bdf8';
    }
  }

  function getConfig() {
    const g = (id, fb) => {
      const el = document.getElementById(id);
      return el ? el.value : fb;
    };
    const c = (id, fb) => {
      const el = document.getElementById(id);
      return el ? el.checked : fb;
    };

    const catalyst = g('auto-bt-catalyst', 'ALL');
    const compareTo = g('auto-bt-compare', 'PREVIOUS');
    const entryMode = g('auto-bt-entry-mode', 'INSTANT');
    const tpPips = Math.max(10, Number(g('auto-bt-tp', 400)));
    const slPips = Math.max(10, Number(g('auto-bt-sl', 200)));
    const maxWait = Math.max(1, Math.min(200, Number(g('auto-bt-maxwait', 18))));
    const initialTrend = g('auto-bt-init-trend', 'BUY');
    const autoBe = c('auto-bt-autobe', true);
    const usePantangan = c('auto-bt-pantangan', false);

    const initialBalance = Math.max(100, Number(g('auto-bt-balance', 10000)));
    const sizingMode = g('auto-bt-sizing-mode', 'risk_pct');
    const sizingVal = Math.max(0.01, Number(g('auto-bt-sizing-val', 1)));

    let lotSize = 0.01;
    if (sizingMode === 'risk_pct') {
      const riskUsd = initialBalance * (sizingVal / 100);
      lotSize = Math.max(0.01, Number((riskUsd / (slPips * 10)).toFixed(2)));
    } else {
      lotSize = Math.max(0.01, Number(sizingVal.toFixed(2)));
    }
    const usdPerPip = lotSize * 10;

    const previewEl = document.getElementById('auto-bt-lot-preview');
    if (previewEl) {
      previewEl.textContent = `${lotSize.toFixed(2)} Lot • Risk -$${Math.round(slPips * usdPerPip)} / Reward +$${Math.round(tpPips * usdPerPip)}`;
    }

    return {
      catalyst,
      compareTo,
      entryMode,
      tpPips,
      slPips,
      maxWait,
      initialTrend,
      autoBe,
      usePantangan,
      initialBalance,
      sizingMode,
      sizingVal,
      lotSize,
      usdPerPip
    };
  }

  function findCandleIndexAtOrAfter(candles, targetSec) {
    let lo = 0, hi = candles.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time >= targetSec) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return ans;
  }

  // D. Mesin Eksekusi Strategi Otomatis
  async function runAutomatedBacktest() {
    const btnRun = document.getElementById('btn-auto-bt-run');
    if (btnRun) {
      btnRun.disabled = true;
      btnRun.textContent = '⏳ Memproses Simulasi...';
    }

    try {
      const cfg = getConfig();
      const range = getRangeYearsFromUI();
      await ensureDataLoaded(range.startYear, range.endYear);

      const allCandles = getSortedCandles();
      const allNews = getAllNews();

      if (!allCandles.length || !allNews.length) {
        alert('Data candle H4 atau jadwal berita belum tersedia. Pastikan koneksi internet aktif lalu coba klik Jalankan Otomatis lagi.');
        return;
      }

      const rangeStartSec = Math.floor(Date.UTC(range.startYear, 0, 1, 0, 0, 0) / 1000);
      const rangeEndSec = Math.floor(Date.UTC(range.endYear, 11, 31, 23, 59, 59) / 1000);

      // Ambil candle dari 15 hari sebelum rangeStartSec hingga akhir data agar posisi akhir tahun bisa tuntas dievaluasi
      const simCandles = allCandles.filter((c) => c.time >= rangeStartSec - 15 * 86400);
      if (!simCandles.length) {
        alert(`Candle H4 untuk rentang ${range.label} belum ditemukan dalam arsip.`);
        return;
      }

      const minCandleTime = simCandles[0].time;
      const maxCandleTime = simCandles[simCandles.length - 1].time;
      const pipSize = 0.1;

      const events = allNews
        .map((ev) => ({
          raw: ev,
          tSec: parseEventTimeSec(ev),
          code: classifyEventCode(ev)
        }))
        .filter((item) => ['NFP', 'CPI', 'FOMC'].includes(item.code))
        .filter((item) => item.tSec >= rangeStartSec && item.tSec <= rangeEndSec)
        .filter((item) => item.tSec >= minCandleTime && item.tSec <= maxCandleTime)
        .filter((item) => cfg.catalyst === 'ALL' || item.code === cfg.catalyst)
        .sort((a, b) => a.tSec - b.tSec);

      let lastResolvedBias = cfg.initialTrend;
      const monthLossStreak = new Map();
      const executedTrades = [];

      for (let idx = 0; idx < events.length; idx++) {
        const { raw: ev, tSec, code } = events[idx];
        const act = parseNum(ev.actualNum ?? ev.actual);
        const ref = parseNum(cfg.compareTo === 'FORECAST' ? (ev.forecastNum ?? ev.forecast) : (ev.previousNum ?? ev.previous));

        let bias = lastResolvedBias;
        if (Number.isFinite(act) && Number.isFinite(ref) && act !== ref) {
          bias = act > ref ? 'SELL' : 'BUY';
        }

        const ym = String(ev.dateISO || '').slice(0, 7) || String(Math.floor(tSec / 2592000));
        const prevFails = monthLossStreak.get(ym) || 0;
        if (cfg.usePantangan && prevFails >= 2) {
          bias = bias === 'BUY' ? 'SELL' : 'BUY';
        }

        // Cari candle H4 yang sedang berjalan saat rilis berita (tSec berada di antara open dan open+4h)
        const newsCandleIdx = findCandleIndexAtOrAfter(simCandles, tSec - 4 * 3600 + 1);
        if (newsCandleIdx < 0 || newsCandleIdx >= simCandles.length - 1) continue;

        let entryIdx = -1;
        let entryPrice = 0;

        if (cfg.entryMode === 'INSTANT') {
          entryIdx = newsCandleIdx;
          // Jika rilis tepat di pembukaan candle pakai open, jika di tengah candle H4 pakai harga saat rilis (pendekatan open/close)
          entryPrice = simCandles[entryIdx].open;
        } else {
          let impulseConfirmed = false;
          const limitIdx = Math.min(simCandles.length - 1, newsCandleIdx + cfg.maxWait);
          for (let k = newsCandleIdx; k <= limitIdx; k++) {
            const bar = simCandles[k];
            const isBull = bar.close > bar.open;
            const isBear = bar.close < bar.open;
            if (!impulseConfirmed) {
              if ((bias === 'BUY' && isBull) || (bias === 'SELL' && isBear)) {
                impulseConfirmed = true;
              }
            } else {
              if ((bias === 'BUY' && isBear) || (bias === 'SELL' && isBull)) {
                if (k + 1 < simCandles.length) {
                  entryIdx = k + 1;
                  entryPrice = simCandles[entryIdx].open;
                }
                break;
              }
            }
          }
        }

        if (entryIdx < 0 || entryPrice <= 0) continue;

        const isBuy = bias === 'BUY';
        const riskDist = Number((cfg.slPips * pipSize).toFixed(2));
        const rewardDist = Number((cfg.tpPips * pipSize).toFixed(2));

        const origSlPrice = Number((isBuy ? entryPrice - riskDist : entryPrice + riskDist).toFixed(2));
        const tpPrice = Number((isBuy ? entryPrice + rewardDist : entryPrice - rewardDist).toFixed(2));
        const beTriggerPrice = Number((isBuy ? entryPrice + riskDist : entryPrice - riskDist).toFixed(2));

        let currentSl = origSlPrice;
        let beTriggered = false;
        let beTime = null;
        let outcome = 'OPEN';
        let exitPrice = simCandles[simCandles.length - 1].close;
        let exitTime = simCandles[simCandles.length - 1].time;
        let durationBars = 1;

        for (let m = entryIdx; m < simCandles.length; m++) {
          const bar = simCandles[m];
          durationBars = (m - entryIdx) + 1;

          if (!beTriggered) {
            const hitOrigSl = isBuy ? (bar.low <= origSlPrice) : (bar.high >= origSlPrice);
            const hitBeLevel = cfg.autoBe && (isBuy ? (bar.high >= beTriggerPrice) : (bar.low <= beTriggerPrice));
            const hitTpDirect = isBuy ? (bar.high >= tpPrice) : (bar.low <= tpPrice);

            if (hitOrigSl && !hitBeLevel) {
              outcome = 'LOSS';
              exitPrice = origSlPrice;
              exitTime = bar.time;
              break;
            }

            if (hitOrigSl && hitBeLevel) {
              const favorFirst = isBuy ? (bar.close >= bar.open) : (bar.close <= bar.open);
              if (!favorFirst) {
                outcome = 'LOSS';
                exitPrice = origSlPrice;
                exitTime = bar.time;
                break;
              }
            }

            if (hitBeLevel) {
              beTriggered = true;
              beTime = bar.time;
              currentSl = entryPrice;

              if (hitTpDirect) {
                outcome = 'WIN';
                exitPrice = tpPrice;
                exitTime = bar.time;
                break;
              }
              const reversedSameBar = isBuy ? (bar.close <= entryPrice) : (bar.close >= entryPrice);
              if (reversedSameBar && m > entryIdx) {
                outcome = 'BE';
                exitPrice = entryPrice;
                exitTime = bar.time;
                break;
              }
              continue;
            }

            if (hitTpDirect) {
              outcome = 'WIN';
              exitPrice = tpPrice;
              exitTime = bar.time;
              break;
            }
          } else {
            const hitBeExit = isBuy ? (bar.low <= entryPrice) : (bar.high >= entryPrice);
            const hitTp = isBuy ? (bar.high >= tpPrice) : (bar.low <= tpPrice);

            if (hitBeExit && hitTp) {
              const tpFirst = isBuy ? (bar.close >= bar.open) : (bar.close <= bar.open);
              outcome = tpFirst ? 'WIN' : 'BE';
              exitPrice = tpFirst ? tpPrice : entryPrice;
              exitTime = bar.time;
              break;
            }
            if (hitBeExit) {
              outcome = 'BE';
              exitPrice = entryPrice;
              exitTime = bar.time;
              break;
            }
            if (hitTp) {
              outcome = 'WIN';
              exitPrice = tpPrice;
              exitTime = bar.time;
              break;
            }
          }
        }

        if (outcome === 'OPEN') {
          const diffPips = Math.round(((isBuy ? (exitPrice - entryPrice) : (entryPrice - exitPrice)) / pipSize));
          outcome = diffPips > 0 ? 'WIN' : (diffPips === 0 ? 'BE' : 'LOSS');
        }

        const pips = outcome === 'WIN' ? cfg.tpPips : (outcome === 'BE' ? 0 : -cfg.slPips);
        lastResolvedBias = bias;
        if (outcome === 'LOSS') {
          monthLossStreak.set(ym, prevFails + 1);
        }

        executedTrades.push({
          no: executedTrades.length + 1,
          newsTime: tSec,
          indicator: code,
          newsTitle: ev.event || ev.title || code,
          actual: ev.actual ?? '-',
          previous: ev.previous ?? '-',
          forecast: ev.forecast ?? '-',
          side: bias,
          entryTime: simCandles[entryIdx].time,
          entryPrice,
          origSlPrice,
          slPrice: currentSl,
          tpPrice,
          beTriggerPrice,
          beTriggered,
          beTime,
          exitTime,
          exitPrice,
          outcome,
          pips,
          durationBars
        });
      }

      let balance = cfg.initialBalance;
      let peak = balance;
      let maxDdUsd = 0;
      let maxDdPct = 0;
      let grossWin = 0;
      let grossLoss = 0;

      hookState.trades = executedTrades.map((tr) => {
        const pnlUsd = Number((tr.pips * cfg.usdPerPip).toFixed(2));
        balance = Number((balance + pnlUsd).toFixed(2));
        if (balance > peak) peak = balance;
        const dd = peak - balance;
        const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
        if (dd > maxDdUsd) maxDdUsd = dd;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
        if (pnlUsd > 0) grossWin += pnlUsd;
        else if (pnlUsd < 0) grossLoss += Math.abs(pnlUsd);

        return Object.assign({}, tr, {
          lotSize: cfg.lotSize,
          pnlUsd,
          balanceAfter: balance
        });
      });

      const wins = hookState.trades.filter((t) => t.outcome === 'WIN').length;
      const beCount = hookState.trades.filter((t) => t.outcome === 'BE').length;
      const losses = hookState.trades.filter((t) => t.outcome === 'LOSS').length;
      const total = hookState.trades.length;
      const netPips = hookState.trades.reduce((s, t) => s + t.pips, 0);
      const netUsd = Number((balance - cfg.initialBalance).toFixed(2));
      const wr = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
      const nonLoss = total > 0 ? (((wins + beCount) / total) * 100).toFixed(1) : '0.0';
      const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? '∞' : '0.00');

      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      setTxt('auto-bt-kpi-total', `${total} (${range.label})`);
      setTxt('auto-bt-kpi-breakdown', `${wins}W • ${beCount} BE (1:1) • ${losses}L`);
      setTxt('auto-bt-kpi-wr', `${wr}%`);
      setTxt('auto-bt-kpi-nonloss', `Non-Loss (Win+BE): ${nonLoss}%`);
      setTxt('auto-bt-kpi-bal', `$${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      const pnlEl = document.getElementById('auto-bt-kpi-pnl');
      if (pnlEl) {
        pnlEl.textContent = `${netUsd >= 0 ? '+' : ''}$${netUsd.toFixed(2)} (${netPips >= 0 ? '+' : ''}${netPips} pips)`;
        pnlEl.style.color = netUsd >= 0 ? '#22c55e' : '#ef4444';
      }
      setTxt('auto-bt-kpi-pf', String(pf));
      setTxt('auto-bt-kpi-dd', `Max DD: $${maxDdUsd.toFixed(2)} (${maxDdPct.toFixed(1)}%)`);

      if (hookState.candleSeries) {
        const markers = [];
        hookState.trades.forEach((tr) => {
          markers.push({
            time: tr.entryTime,
            position: tr.side === 'BUY' ? 'belowBar' : 'aboveBar',
            color: tr.side === 'BUY' ? '#22c55e' : '#ef4444',
            shape: tr.side === 'BUY' ? 'arrowUp' : 'arrowDown',
            text: `#${tr.no} ${tr.side}`
          });
          markers.push({
            time: tr.exitTime,
            position: tr.side === 'BUY' ? 'aboveBar' : 'belowBar',
            color: tr.outcome === 'WIN' ? '#22c55e' : (tr.outcome === 'BE' ? '#f59e0b' : '#ef4444'),
            shape: 'circle',
            text: tr.outcome === 'BE' ? 'BE 1:1' : tr.outcome
          });
        });
        markers.sort((a, b) => a.time - b.time);
        try { hookState.candleSeries.setMarkers(markers); } catch (_) {}
      }

      renderJournalRows();
      if (hookState.trades.length > 0) {
        inspectTradeOnChart(0);
      }
    } finally {
      if (btnRun) {
        btnRun.disabled = false;
        btnRun.textContent = '🚀 Jalankan Otomatis (Full Periode)';
      }
    }
  }

  function clearChartLines() {
    if (!hookState.candleSeries) return;
    hookState.priceLines.forEach((pl) => {
      try { hookState.candleSeries.removePriceLine(pl); } catch (_) {}
    });
    hookState.priceLines = [];
  }

  function inspectTradeOnChart(idx) {
    if (idx < 0 || idx >= hookState.trades.length) return;
    hookState.activeTradeIdx = idx;
    const tr = hookState.trades[idx];

    if (hookState.candleSeries && hookState.chart && window.LightweightCharts) {
      // Pastikan seluruh candle rentang trade tampil di chart bila user mensimulasikan multi-tahun
      const allC = getSortedCandles();
      if (allC.length > 0) {
        const winStart = tr.entryTime - (40 * 4 * 3600);
        const winEnd = tr.exitTime + (30 * 4 * 3600);
        const sliceForChart = allC.filter((c) => c.time >= winStart - (120 * 4 * 3600) && c.time <= winEnd + (120 * 4 * 3600));
        if (sliceForChart.length > 0) {
          try {
            hookState.candleSeries.setData(sliceForChart);
            hookState.candleSeries.setMarkers([
              {
                time: tr.entryTime,
                position: tr.side === 'BUY' ? 'belowBar' : 'aboveBar',
                color: tr.side === 'BUY' ? '#22c55e' : '#ef4444',
                shape: tr.side === 'BUY' ? 'arrowUp' : 'arrowDown',
                text: `#${tr.no} ${tr.side} @ ${tr.entryPrice.toFixed(2)}`
              },
              {
                time: tr.exitTime,
                position: tr.side === 'BUY' ? 'aboveBar' : 'belowBar',
                color: tr.outcome === 'WIN' ? '#22c55e' : (tr.outcome === 'BE' ? '#f59e0b' : '#ef4444'),
                shape: 'circle',
                text: `${tr.outcome === 'BE' ? 'BE 1:1' : tr.outcome} (${tr.pips >= 0 ? '+' : ''}${tr.pips}p)`
              }
            ].sort((a, b) => a.time - b.time));
          } catch (_) {}
        }
      }

      clearChartLines();
      const lineStyle = window.LightweightCharts.LineStyle || { Solid: 0, Dotted: 1, Dashed: 2 };
      hookState.priceLines.push(hookState.candleSeries.createPriceLine({
        price: tr.entryPrice,
        color: '#38bdf8',
        lineWidth: 2,
        lineStyle: lineStyle.Solid,
        axisLabelVisible: true,
        title: `ENTRY ${tr.side}`
      }));
      hookState.priceLines.push(hookState.candleSeries.createPriceLine({
        price: tr.tpPrice,
        color: '#22c55e',
        lineWidth: 2,
        lineStyle: lineStyle.Dashed,
        axisLabelVisible: true,
        title: 'TP (1:2)'
      }));
      if (tr.beTriggered) {
        hookState.priceLines.push(hookState.candleSeries.createPriceLine({
          price: tr.origSlPrice,
          color: '#64748b',
          lineWidth: 1,
          lineStyle: lineStyle.Dotted,
          axisLabelVisible: false,
          title: 'SL Awal'
        }));
        hookState.priceLines.push(hookState.candleSeries.createPriceLine({
          price: tr.entryPrice,
          color: '#f59e0b',
          lineWidth: 2,
          lineStyle: lineStyle.Dashed,
          axisLabelVisible: true,
          title: 'SL → BE (1:1)'
        }));
      } else {
        hookState.priceLines.push(hookState.candleSeries.createPriceLine({
          price: tr.slPrice,
          color: '#ef4444',
          lineWidth: 2,
          lineStyle: lineStyle.Dashed,
          axisLabelVisible: true,
          title: 'SL'
        }));
      }

      try {
        hookState.chart.timeScale().setVisibleRange({
          from: tr.entryTime - (25 * 4 * 3600),
          to: tr.exitTime + (20 * 4 * 3600)
        });
      } catch (_) {}
    }

    const box = document.getElementById('auto-bt-active-inspector');
    if (box) {
      const col = tr.outcome === 'WIN' ? '#22c55e' : (tr.outcome === 'BE' ? '#f59e0b' : '#ef4444');
      const resLabel = tr.outcome === 'WIN' ? `WIN (+${tr.pips} pips)` : (tr.outcome === 'BE' ? 'BE 1:1 (0 pips)' : `LOSS (${tr.pips} pips)`);
      box.style.display = 'block';
      box.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:center;">
          <div>
            <span style="background:${tr.side === 'BUY' ? '#14532d' : '#7f1d1d'};color:#fff;padding:2px 7px;border-radius:5px;font-weight:800;">#${tr.no} ${tr.side}</span>
            <strong style="margin-left:6px;color:#f8fafc;">${tr.newsTitle}</strong>
            <span style="color:#94a3b8;margin-left:6px;">(${fmtWib(tr.newsTime)} • Act: ${tr.actual} | Prev: ${tr.previous})</span>
          </div>
          <div style="font-weight:800;color:${col};">${resLabel} • ${tr.pnlUsd >= 0 ? '+' : ''}$${tr.pnlUsd.toFixed(2)}</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:6px;color:#cbd5e1;">
          <span>Entry: <b>${tr.entryPrice.toFixed(2)}</b></span>
          <span>SL Awal: <b>${tr.origSlPrice.toFixed(2)}</b></span>
          <span>SL Akhir: <b style="color:${tr.beTriggered ? '#fbbf24' : '#cbd5e1'};">${tr.slPrice.toFixed(2)}${tr.beTriggered ? ' (BE 1:1 Terpicu)' : ''}</b></span>
          <span>TP (1:2): <b>${tr.tpPrice.toFixed(2)}</b></span>
          <span>Exit: <b>${tr.exitPrice.toFixed(2)}</b> (${tr.durationBars} bar H4)</span>
        </div>
      `;
    }

    document.querySelectorAll('#auto-bt-journal-body tr[data-tidx]').forEach((row) => {
      row.style.background = Number(row.getAttribute('data-tidx')) === idx ? '#1e293b' : '#0f172a';
    });
  }

  function renderJournalRows() {
    const tbody = document.getElementById('auto-bt-journal-body');
    if (!tbody) return;
    const fRes = document.getElementById('auto-bt-filter-res')?.value || 'ALL';
    const fCat = document.getElementById('auto-bt-filter-cat')?.value || 'ALL';

    const list = hookState.trades.filter((tr) => {
      if (fRes !== 'ALL' && tr.outcome !== fRes) return false;
      if (fCat !== 'ALL' && tr.indicator !== fCat) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="12" style="padding:16px;text-align:center;color:#64748b;">Belum ada transaksi otomatis yang ditampilkan.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map((tr) => {
      const idx = tr.no - 1;
      const bg = tr.outcome === 'WIN' ? '#14532d' : (tr.outcome === 'BE' ? '#78350f' : '#7f1d1d');
      const fg = tr.outcome === 'WIN' ? '#4ade80' : (tr.outcome === 'BE' ? '#fbbf24' : '#f87171');
      const slTxt = tr.beTriggered
        ? `${tr.origSlPrice.toFixed(2)} → <b style="color:#fbbf24;">${tr.slPrice.toFixed(2)} (BE)</b>`
        : tr.slPrice.toFixed(2);
      return `
        <tr data-tidx="${idx}" style="border-bottom:1px solid #1e293b;cursor:pointer;">
          <td style="padding:8px 10px;color:#94a3b8;font-weight:700;">${tr.no}</td>
          <td style="padding:8px 10px;">${fmtWib(tr.newsTime)}</td>
          <td style="padding:8px 10px;color:#38bdf8;font-weight:700;">${tr.indicator}</td>
          <td style="padding:8px 10px;font-weight:800;color:${tr.side === 'BUY' ? '#22c55e' : '#ef4444'};">${tr.side}</td>
          <td style="padding:8px 10px;">${tr.entryPrice.toFixed(2)}</td>
          <td style="padding:8px 10px;">${slTxt}</td>
          <td style="padding:8px 10px;color:#94a3b8;">${tr.tpPrice.toFixed(2)}</td>
          <td style="padding:8px 10px;">${tr.exitPrice.toFixed(2)}</td>
          <td style="padding:8px 10px;"><span style="background:${bg};color:${fg};padding:2px 7px;border-radius:5px;font-weight:800;">${tr.outcome === 'BE' ? 'BE (1:1)' : tr.outcome}</span></td>
          <td style="padding:8px 10px;font-weight:800;color:${fg};">${tr.pips >= 0 ? '+' : ''}${tr.pips}</td>
          <td style="padding:8px 10px;font-weight:800;color:${fg};">${tr.pnlUsd >= 0 ? '+' : ''}$${tr.pnlUsd.toFixed(2)}</td>
          <td style="padding:8px 10px;font-weight:700;color:#f8fafc;">$${tr.balanceAfter.toFixed(2)}</td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr[data-tidx]').forEach((row) => {
      row.addEventListener('click', () => {
        inspectTradeOnChart(Number(row.getAttribute('data-tidx')));
      });
    });
  }

  function mountAutoBacktestBar() {
    if (!document.body || document.getElementById('auto-bt-control-deck')) return;

    const deck = document.createElement('section');
    deck.id = 'auto-bt-control-deck';
    deck.style.cssText = 'max-width:1200px;margin:12px auto 28px;padding:0 12px;font-family:system-ui,-apple-system,sans-serif;color:#e2e8f0;';
    deck.innerHTML = `
      <div style="background:#0f172a;border:1px solid #f59e0b;border-radius:14px;padding:14px;margin-bottom:14px;box-shadow:0 10px 28px rgba(0,0,0,0.35);">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
          <div>
            <div style="font-size:14px;font-weight:900;color:#fbbf24;">🤖 ENGINE BACKTEST OTOMATIS XAUUSD H4 (DUPLIKAT MESIN MARKET REPLAY)</div>
            <div id="auto-bt-data-status" style="font-size:11px;color:#38bdf8;margin-top:2px;">Menyambungkan ke feed candle H4 & berita Market Replay...</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:7px;">
            <button id="btn-auto-bt-run" type="button"
              style="background:#f59e0b;border:1px solid #fbbf24;color:#0f172a;padding:8px 14px;border-radius:9px;font-size:12px;font-weight:900;cursor:pointer;">
              🚀 Jalankan Otomatis (Full Periode)
            </button>
            <button id="btn-auto-bt-next" type="button"
              style="background:#0284c7;border:1px solid #38bdf8;color:#fff;padding:8px 12px;border-radius:9px;font-size:12px;font-weight:800;cursor:pointer;">
              ⚡ Next Trade
            </button>
            <button id="btn-auto-bt-play" type="button"
              style="background:#16a34a;border:1px solid #22c55e;color:#fff;padding:8px 12px;border-radius:9px;font-size:12px;font-weight:800;cursor:pointer;">
              ▶ Auto-Play
            </button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
          <div>
            <label style="display:block;font-size:11px;color:#fbbf24;font-weight:700;margin-bottom:4px;">Rentang Pengujian Otomatis</label>
            <select id="auto-bt-period" style="width:100%;background:#020617;border:1px solid #f59e0b;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:800;">
              <option value="ACTIVE">Ikuti Periode Replay di Atas</option>
              <option value="2020">Tahun 2020 (Full Tahun)</option>
              <option value="2020_2026">2020–2026 (Era Modern)</option>
              <option value="2010_2019">2010–2019 (Arsip Historis)</option>
              <option value="2010_2026">2010–2026 (Full 17 Tahun)</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Katalis Berita USD</label>
            <select id="auto-bt-catalyst" style="width:100%;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;">
              <option value="ALL">SEMUA (NFP + CPI + FOMC)</option>
              <option value="NFP">NFP Saja</option>
              <option value="CPI">CPI Saja</option>
              <option value="FOMC">FOMC / Suku Bunga</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Acuan Pembacaan News</label>
            <select id="auto-bt-compare" style="width:100%;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;">
              <option value="PREVIOUS">Actual vs Previous</option>
              <option value="FORECAST">Actual vs Forecast</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Mode Entry Otomatis</label>
            <select id="auto-bt-entry-mode" style="width:100%;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;">
              <option value="INSTANT">Langsung saat Rilis News</option>
              <option value="PULLBACK">Konfirmasi 2-Tahap (Pullback H4)</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Take Profit (Pips)</label>
            <input id="auto-bt-tp" type="number" value="400" min="10" step="10"
              style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Stop Loss (Pips)</label>
            <input id="auto-bt-sl" type="number" value="200" min="10" step="10"
              style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Max Wait (Candle H4)</label>
            <input id="auto-bt-maxwait" type="number" value="18" min="1" max="200"
              style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Modal Awal ($)</label>
            <input id="auto-bt-balance" type="number" value="10000" min="100" step="100"
              style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 9px;font-size:12px;font-weight:700;" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;">Mode Lot & Nilai</label>
            <div style="display:flex;gap:5px;">
              <select id="auto-bt-sizing-mode" style="width:55%;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 6px;font-size:11px;font-weight:700;">
                <option value="risk_pct">Risk %</option>
                <option value="fixed_lot">Fixed Lot</option>
              </select>
              <input id="auto-bt-sizing-val" type="number" value="1" min="0.01" step="0.1"
                style="width:45%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:7px 7px;font-size:12px;font-weight:700;" />
            </div>
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-top:8px;border-top:1px solid #1e293b;">
          <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;">
            <label style="display:inline-flex;align-items:center;gap:7px;cursor:pointer;font-size:12px;font-weight:800;color:#fbbf24;">
              <input id="auto-bt-autobe" type="checkbox" checked style="width:16px;height:16px;accent-color:#f59e0b;" />
              Auto BE saat 1:1 (SL pindah ke Entry)
            </label>
            <label style="display:inline-flex;align-items:center;gap:7px;cursor:pointer;font-size:12px;font-weight:700;color:#cbd5e1;">
              <input id="auto-bt-pantangan" type="checkbox" style="width:16px;height:16px;accent-color:#38bdf8;" />
              Aktifkan Pantangan 2/3 Bulanan
            </label>
          </div>
          <div id="auto-bt-lot-preview" style="font-size:12px;font-weight:800;color:#38bdf8;">0.05 Lot • Risk -$100 / Reward +$200</div>
        </div>

        <div id="auto-bt-active-inspector" style="display:none;margin-top:10px;background:#020617;border:1px solid #1e293b;border-radius:10px;padding:10px;font-size:12px;"></div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:14px;">
        <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;">
          <div style="font-size:11px;color:#94a3b8;">Total Eksekusi</div>
          <div id="auto-bt-kpi-total" style="font-size:20px;font-weight:800;color:#f8fafc;margin-top:3px;">0</div>
          <div id="auto-bt-kpi-breakdown" style="font-size:11px;color:#fbbf24;margin-top:2px;">0W • 0 BE (1:1) • 0L</div>
        </div>
        <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;">
          <div style="font-size:11px;color:#94a3b8;">Win Rate / Non-Loss</div>
          <div id="auto-bt-kpi-wr" style="font-size:20px;font-weight:800;color:#22c55e;margin-top:3px;">0.0%</div>
          <div id="auto-bt-kpi-nonloss" style="font-size:11px;color:#fbbf24;margin-top:2px;">Non-Loss (Win+BE): 0.0%</div>
        </div>
        <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;">
          <div style="font-size:11px;color:#94a3b8;">Saldo Akhir & Net P&L</div>
          <div id="auto-bt-kpi-bal" style="font-size:20px;font-weight:800;color:#38bdf8;margin-top:3px;">$10,000.00</div>
          <div id="auto-bt-kpi-pnl" style="font-size:11px;color:#22c55e;margin-top:2px;">+$0.00 (0 pips)</div>
        </div>
        <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;">
          <div style="font-size:11px;color:#94a3b8;">Profit Factor & Max DD</div>
          <div id="auto-bt-kpi-pf" style="font-size:20px;font-weight:800;color:#f8fafc;margin-top:3px;">0.00</div>
          <div id="auto-bt-kpi-dd" style="font-size:11px;color:#f87171;margin-top:2px;">Max DD: $0.00 (0.0%)</div>
        </div>
      </div>

      <div style="background:#0f172a;border:1px solid #1e293b;border-radius:14px;padding:12px;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <div>
            <div style="font-size:13px;font-weight:800;color:#f8fafc;">📒 JURNAL TRANSAKSI TERTUTUP (BACKTEST OTOMATIS)</div>
            <div style="font-size:11px;color:#94a3b8;">Klik salah satu transaksi untuk menyorot titik Entry, SL → BE (1:1), dan TP di grafik H4 di atas.</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <select id="auto-bt-filter-res" style="background:#020617;border:1px solid #334155;color:#e2e8f0;border-radius:8px;padding:6px 9px;font-size:12px;font-weight:700;">
              <option value="ALL">Semua Hasil</option>
              <option value="WIN">WIN (+TP)</option>
              <option value="BE">BE (1:1 → Entry)</option>
              <option value="LOSS">LOSS (-SL)</option>
            </select>
            <select id="auto-bt-filter-cat" style="background:#020617;border:1px solid #334155;color:#e2e8f0;border-radius:8px;padding:6px 9px;font-size:12px;font-weight:700;">
              <option value="ALL">Semua News</option>
              <option value="NFP">NFP</option>
              <option value="CPI">CPI</option>
              <option value="FOMC">FOMC</option>
            </select>
            <button id="btn-auto-bt-csv" type="button"
              style="background:#16a34a;border:1px solid #22c55e;color:#fff;padding:6px 11px;border-radius:8px;font-size:12px;font-weight:800;cursor:pointer;">
              ⬇ Export CSV
            </button>
          </div>
        </div>
        <div style="overflow-x:auto;max-height:420px;border:1px solid #1e293b;border-radius:10px;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;text-align:left;white-space:nowrap;">
            <thead style="background:#020617;color:#94a3b8;position:sticky;top:0;z-index:2;">
              <tr>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">#</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Waktu News (WIB)</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Katalis</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Arah</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Entry</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">SL Awal → SL Akhir</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">TP (1:2)</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Exit</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Status</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Pips</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Net P&L ($)</th>
                <th style="padding:9px 10px;border-bottom:1px solid #1e293b;">Ekuitas ($)</th>
              </tr>
            </thead>
            <tbody id="auto-bt-journal-body" style="background:#0f172a;">
              <tr><td colspan="12" style="padding:16px;text-align:center;color:#64748b;">Pilih rentang di atas lalu klik "🚀 Jalankan Otomatis (Full Periode)".</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;

    const mainEl = document.querySelector('main') || document.body;
    mainEl.appendChild(deck);
    updateDetectedDataBadge();
    getConfig();

    document.getElementById('btn-auto-bt-run')?.addEventListener('click', runAutomatedBacktest);
    document.getElementById('btn-auto-bt-next')?.addEventListener('click', async () => {
      if (!hookState.trades.length) await runAutomatedBacktest();
      if (hookState.trades.length) {
        inspectTradeOnChart((hookState.activeTradeIdx + 1) % hookState.trades.length);
      }
    });
    document.getElementById('btn-auto-bt-play')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (hookState.isAutoPlaying) {
        clearInterval(hookState.autoPlayTimer);
        hookState.isAutoPlaying = false;
        btn.textContent = '▶ Auto-Play';
        return;
      }
      if (!hookState.trades.length) await runAutomatedBacktest();
      if (!hookState.trades.length) return;
      hookState.isAutoPlaying = true;
      btn.textContent = '⏸ Pause';
      hookState.autoPlayTimer = setInterval(() => {
        if (hookState.activeTradeIdx + 1 >= hookState.trades.length) {
          clearInterval(hookState.autoPlayTimer);
          hookState.isAutoPlaying = false;
          btn.textContent = '▶ Auto-Play';
          return;
        }
        inspectTradeOnChart(hookState.activeTradeIdx + 1);
      }, 950);
    });

    ['auto-bt-period', 'auto-bt-tp', 'auto-bt-sl', 'auto-bt-balance', 'auto-bt-sizing-mode', 'auto-bt-sizing-val', 'auto-bt-autobe', 'auto-bt-entry-mode', 'auto-bt-catalyst', 'auto-bt-compare', 'auto-bt-pantangan'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        getConfig();
        if (hookState.trades.length > 0) runAutomatedBacktest();
      });
    });

    document.getElementById('auto-bt-filter-res')?.addEventListener('change', renderJournalRows);
    document.getElementById('auto-bt-filter-cat')?.addEventListener('change', renderJournalRows);

    document.getElementById('btn-auto-bt-csv')?.addEventListener('click', () => {
      if (!hookState.trades.length) return;
      const hdr = ['No', 'Waktu_WIB', 'Katalis', 'Arah', 'Entry', 'SL_Awal', 'SL_Akhir', 'Auto_BE_1_1', 'TP', 'Exit', 'Hasil', 'Pips', 'Lot', 'PnL_USD', 'Ekuitas_USD'];
      const rows = hookState.trades.map((tr) => [
        tr.no, `"${fmtWib(tr.newsTime)}"`, tr.indicator, tr.side,
        tr.entryPrice.toFixed(2), tr.origSlPrice.toFixed(2), tr.slPrice.toFixed(2),
        tr.beTriggered ? 'YA' : 'TIDAK', tr.tpPrice.toFixed(2), tr.exitPrice.toFixed(2),
        tr.outcome, tr.pips, tr.lotSize, tr.pnlUsd.toFixed(2), tr.balanceAfter.toFixed(2)
      ].join(','));
      const blob = new Blob([[hdr.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `xauusd-h4-auto-backtest-${Date.now()}.csv`;
      a.click();
    });
  }

  window.addEventListener('DOMContentLoaded', mountAutoBacktestBar);
  setInterval(mountAutoBacktestBar, 300);
})();
