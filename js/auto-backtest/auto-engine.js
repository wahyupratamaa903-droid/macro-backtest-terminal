
// === VISUAL AUTOPILOT MARKET REPLAY & PROBABILITY LAB ===
(function () {
  if (window.__xauVisualAutopilotInstalled) return;
  window.__xauVisualAutopilotInstalled = true;

  const state = {
    enabled: true,
    autoBe: true,
    floatingMode: 'SMART_SAME_BE', // SMART_SAME_BE | STRICT_SINGLE | UNLIMITED_STACK
    maxWaitBars: 0,                // 0 = Tanpa Batas Kadaluarsa
    ignoreDoji: true,              // true = lewati Doji tanpa makan batas waktu
    pipSize: 0.1,
    decimals: 2,
    barSec: 14400,
    lastSeriesEventAt: 0,
    catalystFilter: 'ALL',         // ALL | NFP | CPI | FOMC
    initialBias: 'BUY',

    // Data penuh untuk evaluasi & Lab Probabilitas
    allCandlesMap: new Map(),
    allNewsMap: new Map(),
    chartIsWibShifted: false,

    // State machine real-time candle-by-candle
    lastProcessedBarTime: 0,
    prevVisibleCount: 0,
    lastResolvedBias: 'BUY',
    activeSetup: null, // { id, code, title, newsTime, bias, stage: 'WAIT_PULLBACK'|'WAIT_CONFIRM', barsWaited, actual, previous }
    triggeredNewsIds: new Set(),
    autoJumpTimer: null,
    isAutoJumping: false
  };

  function normSec(raw) {
    if (raw === null || raw === undefined || raw === '') return 0;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }

  function detectWibShift(sec) {
    const hr = new Date(sec * 1000).getUTCHours();
    if (hr % 4 === 1) return true;
    if (hr % 4 === 2) return false;
    return null;
  }

  function detectMarketMeta() {
    if (state.allCandlesMap.size < 2) return;
    const sorted = Array.from(state.allCandlesMap.values()).sort((a, b) => a.time - b.time);
    const tail = sorted.slice(-120);
    const closes = tail.map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
    if (closes.length) {
      const medPrice = closes[Math.floor(closes.length / 2)];
      if (medPrice < 20) { state.pipSize = 0.0001; state.decimals = 5; }
      else { state.pipSize = 0.1; state.decimals = 2; }
    }
    const diffs = [];
    for (let i = 1; i < tail.length; i++) {
      const d = tail[i].time - tail[i - 1].time;
      if (d > 0 && d <= 86400) diffs.push(d);
    }
    if (diffs.length) {
      diffs.sort((a, b) => a - b);
      const medDiff = diffs[Math.floor(diffs.length / 2)];
      const known = [60, 300, 900, 1800, 3600, 7200, 14400, 86400];
      state.barSec = known.reduce((best, cur) => (Math.abs(cur - medDiff) < Math.abs(best - medDiff) ? cur : best), 14400);
    }
  }

  function ingestCandles(arr) {
    if (!Array.isArray(arr) || !arr.length) return;
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      if (!it) continue;
      let t = 0, o = NaN, h = NaN, l = NaN, c = NaN;
      if (Array.isArray(it) && it.length >= 5) {
        t = normSec(it[0]);
        o = Number(it[1]); h = Number(it[2]); l = Number(it[3]); c = Number(it[4]);
      } else if (typeof it === 'object') {
        o = Number(it.open ?? it.o); h = Number(it.high ?? it.h);
        l = Number(it.low ?? it.l); c = Number(it.close ?? it.c);
        if (it.time !== undefined && it.time !== null) {
          t = normSec(it.time);
        } else if (it.openTime !== undefined && it.openTime !== null) {
          t = normSec(it.openTime);
        } else if (it.timeWibSec !== undefined && it.timeWibSec !== null) {
          t = normSec(it.timeWibSec) - 7 * 3600;
        }
        state.chartIsWibShifted = false;
      }
      if (t > 1200000000 && Number.isFinite(o) && Number.isFinite(c)) {
        state.allCandlesMap.set(t, { time: t, open: o, high: h, low: l, close: c });
      }
    }
    detectMarketMeta();
  }

  function ingestNews(arr) {
    if (!Array.isArray(arr) || !arr.length) return;
    const scoreEv = (ev) => {
      const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '-';
      const title = String(ev.event || ev.title || '').trim();
      const titleUp = title.toUpperCase();
      let s = 0;
      if (/NON-FARM|NONFARM|CPI Y\/Y|FED FUNDS|FEDERAL FUNDS/.test(titleUp)) s += 6;
      if (title.length > 6 && !/^(NFP|CPI|BUNGA|FOMC)$/.test(titleUp)) s += 4;
      if (hasVal(ev.actual)) s += 3;
      if (hasVal(ev.forecast)) s += 2;
      if (hasVal(ev.previous)) s += 2;
      if (hasVal(ev.actual) && hasVal(ev.previous) && String(ev.actual).trim() === String(ev.previous).trim() && title.length <= 5) s -= 3;
      return s;
    };
    for (let i = 0; i < arr.length; i++) {
      const ev = arr[i];
      if (!ev || typeof ev !== 'object') continue;
      const title = String(ev.event || ev.title || ev.code || '');
      const dateStr = String(ev.dateISO || ev.date || '');
      if (!title && !dateStr) continue;

      const cat = classifyCode(ev);
      const tSec = parseEventTimeSec(ev);
      if (['NFP', 'CPI', 'FOMC'].includes(cat) && tSec > 0) {
        let existingKey = null;
        let existingEv = null;
        for (const [k, prev] of state.allNewsMap.entries()) {
          if (classifyCode(prev) === cat && Math.abs(tSec - parseEventTimeSec(prev)) <= 48 * 3600) {
            existingKey = k;
            existingEv = prev;
            break;
          }
        }
        if (existingKey) {
          if (scoreEv(ev) > scoreEv(existingEv)) {
            state.allNewsMap.delete(existingKey);
            const newKey = `${cat}_${Math.floor(tSec / 86400)}`;
            state.allNewsMap.set(newKey, ev);
          }
          continue;
        }
      }
      const key = ['NFP', 'CPI', 'FOMC'].includes(cat) && tSec > 0
        ? `${cat}_${Math.floor(tSec / 86400)}`
        : (ev.id || `${dateStr}_${ev.timeWIB || ''}_${ev.code || title}`);
      state.allNewsMap.set(key, ev);
    }
  }

  function inspectPayload(payload) {
    if (!payload) return;
    const lists = Array.isArray(payload)
      ? [payload]
      : (typeof payload === 'object' ? Object.values(payload).filter((v) => Array.isArray(v) && v.length > 0) : []);
    for (const arr of lists) {
      const first = arr[0];
      if (Array.isArray(first) && first.length >= 5 && Number(first[0]) > 1200000000) {
        ingestCandles(arr);
      } else if (first && typeof first === 'object') {
        if (('open' in first && 'close' in first) || ('o' in first && 'c' in first)) ingestCandles(arr);
        else if ('actual' in first || 'actualNum' in first || 'dateISO' in first || 'timeWIB' in first) ingestNews(arr);
      }
    }
  }

  // Tangkap fetch data candle & berita dari Market Replay
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    const resp = await origFetch(input, init);
    if (urlStr.includes('/api/') || urlStr.includes('.json')) {
      try {
        const cloned = resp.clone();
        const data = await cloned.json();
        inspectPayload(data);
      } catch (_) {}
    }
    return resp;
  };

  // Tangkap update candle dari LightweightCharts setiap kali user Play / +1 Candle / Next News
  function wrapChartLib(lib) {
    if (!lib || lib.__autopilotChartWrapped || typeof lib.createChart !== 'function') return lib;
    lib.__autopilotChartWrapped = true;
    const origCreate = lib.createChart.bind(lib);
    lib.createChart = function (container, opts) {
      const chart = origCreate(container, opts);
      const wrapSeries = (series) => {
        if (!series || series.__autopilotSeriesWrapped) return series;
        series.__autopilotSeriesWrapped = true;
        if (typeof series.setData === 'function') {
          const origSet = series.setData.bind(series);
          series.setData = function (data) {
            const res = origSet(data);
            if (Array.isArray(data) && data.length > 0) {
              ingestCandles(data);
              onReplayVisibleBarsUpdated(data);
            }
            return res;
          };
        }
        if (typeof series.update === 'function') {
          const origUpd = series.update.bind(series);
          series.update = function (bar) {
            const res = origUpd(bar);
            if (bar && bar.time) {
              ingestCandles([bar]);
              onReplaySingleBarStep(bar);
            }
            return res;
          };
        }
        return series;
      };
      if (typeof chart.addCandlestickSeries === 'function') {
        const origAdd = chart.addCandlestickSeries.bind(chart);
        chart.addCandlestickSeries = (o) => wrapSeries(origAdd(o));
      }
      if (typeof chart.addSeries === 'function') {
        const origAddS = chart.addSeries.bind(chart);
        chart.addSeries = (t, o) => wrapSeries(origAddS(t, o));
      }
      return chart;
    };
    return lib;
  }

  if (window.LightweightCharts) wrapChartLib(window.LightweightCharts);
  else {
    let _lwc;
    try {
      Object.defineProperty(window, 'LightweightCharts', {
        configurable: true,
        enumerable: true,
        get: () => _lwc,
        set: (v) => { _lwc = wrapChartLib(v); }
      });
    } catch (_) {}
  }

  function parseEventTimeSec(ev) {
    if (!ev) return 0;
    const raw = normSec(ev.time ?? ev.timeSec ?? ev.timestampSec ?? ev.newsCandleTimeSec ?? ev.timestamp);
    if (raw > 1e9) return raw;
    const dateStr = String(ev.dateISO || ev.date || '').trim();
    const timeStr = String(ev.timeWIB || ev.timeWib || ev.wib || '20:30').replace(/\s*WIB/i, '').replace('.', ':').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const hhmm = /^\d{1,2}:\d{2}$/.test(timeStr) ? timeStr.padStart(5, '0') : '20:30';
      const ms = Date.parse(`${dateStr}T${hhmm}:00+07:00`);
      if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
    }
    return 0;
  }

  function parseNum(v) {
    if (v === null || v === undefined) return NaN;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const raw = String(v).trim();
    if (!raw || raw === '-' || /^n\/?a$/i.test(raw)) return NaN;
    const cleaned = raw.replace(/[<>~≈\s,]/g, '').replace(/\u2212/g, '-').replace(/%/g, '');
    const m = cleaned.match(/^([+-]?\d*\.?\d+)([KMBT])?$/i);
    if (!m) {
      const fallback = Number(cleaned.replace(/[^0-9.+-]/g, ''));
      return Number.isFinite(fallback) ? fallback : NaN;
    }
    const base = Number(m[1]);
    if (!Number.isFinite(base)) return NaN;
    const suf = (m[2] || '').toUpperCase();
    const mult = suf === 'K' ? 1e3 : suf === 'M' ? 1e6 : suf === 'B' ? 1e9 : suf === 'T' ? 1e12 : 1;
    return base * mult;
  }

  function parseEventValue(rawEv, key) {
    const strVal = parseNum(rawEv[key]);
    if (Number.isFinite(strVal)) return strVal;
    return parseNum(rawEv[key + 'Num']);
  }

  function classifyCode(ev) {
    const c = String(ev.code || ev.category || '').toUpperCase().trim();
    if (c === 'CPI_MOM' || c === 'CORE_CPI' || c === 'UNRATE' || c === 'RETAIL' || c === 'GDP' || c === 'PPI') return 'OTHER';
    if (c === 'NFP') return 'NFP';
    if (c === 'CPI') return 'CPI';
    if (c === 'RATE' || c === 'FOMC' || c === 'FED' || c === 'BUNGA') return 'FOMC';
    const s = `${ev.code || ''} ${ev.category || ''} ${ev.indicator || ''} ${ev.event || ''} ${ev.title || ''} ${ev.label || ''}`.toUpperCase();
    if (/\bNFP\b|NON-FARM|NONFARM/.test(s)) return 'NFP';
    if (/CORE\s+CPI|CPI\s*M\/M|CONSUMER PRICE INDEX\s*\(?\s*M\/M|\bCPI[_\s-]*MOM\b/.test(s)) return 'OTHER';
    if (/\bCPI\b|CONSUMER PRICE/.test(s)) return 'CPI';
    if (/\bFOMC\b|FEDERAL FUNDS|FED FUNDS|FED RATE|INTEREST RATE|SUKU BUNGA|\bBUNGA\b|MONETARY POLICY|\bFFR\b/.test(s)) return 'FOMC';
    return 'OTHER';
  }

  function fmtWib(sec) {
    if (!sec) return '-';
    const offset = state.chartIsWibShifted ? 0 : 7 * 3600;
    const d = new Date((Number(sec) + offset) * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`;
  }

  // Helper interaksi ke kontrol asli Market Replay
  function findNativeButton(regex) {
    return Array.from(document.querySelectorAll('button')).find(
      (b) => !b.closest('#autopilot-replay-deck') && !b.closest('#autopilot-prob-lab') && regex.test((b.textContent || '').trim())
    );
  }

  function getNativeOpenPositionsSummary() {
    try {
      const api = window.__REPLAY_OPEN_POS_API__;
      if (api && typeof api.getAll === 'function') {
        const list = api.getAll();
        const count = list.length;
        const hasBuy = list.some((p) => String(p.side || '').toUpperCase() === 'BUY');
        const hasSell = list.some((p) => String(p.side || '').toUpperCase() === 'SELL');
        const isAtBe = count > 0 && list.every((p) => {
          const entry = Number(p.entryPrice);
          const sl = Number(p.slPrice);
          if (!Number.isFinite(entry) || !Number.isFinite(sl) || sl <= 0) return false;
          const beTol = state.pipSize * 0.5;
          return String(p.side || '').toUpperCase() === 'BUY' ? sl >= entry - beTol : sl <= entry + beTol;
        });
        return { count, hasBuy, hasSell, isAtBe };
      }
    } catch (_) {}
    // Membaca kartu POSISI TERBUKA asli milik Market Replay
    const activeCountEl = Array.from(document.querySelectorAll('div,span')).find((el) => {
      const prev = el.previousElementSibling?.textContent || '';
      return prev.trim().toUpperCase() === 'AKTIF' && /^\d+$/.test((el.textContent || '').trim());
    });
    const count = activeCountEl ? Number(activeCountEl.textContent.trim()) : 0;

    // Cek teks arah & status BE pada daftar posisi terbuka
    const bodyText = document.body ? document.body.innerText : '';
    const hasBuy = /\bBUY\b.*(SL:|TP:|Floating)/i.test(bodyText) || Array.from(document.querySelectorAll('[class*="pos"], [id*="pos"]')).some((el) => /\bBUY\b/.test(el.textContent || '') && /\d+\.\d{2}/.test(el.textContent || ''));
    const hasSell = /\bSELL\b.*(SL:|TP:|Floating)/i.test(bodyText) || Array.from(document.querySelectorAll('[class*="pos"], [id*="pos"]')).some((el) => /\bSELL\b/.test(el.textContent || '') && /\d+\.\d{2}/.test(el.textContent || ''));
    const isAtBe = /\bBE\b|\bBreak.?Even\b|\+0\.00/i.test(
      Array.from(document.querySelectorAll('*')).filter((el) => el.children.length === 0 && /SL\s*:/.test(el.textContent || '')).map((el) => el.textContent).join(' ')
    );

    return { count, hasBuy, hasSell, isAtBe };
  }

  function triggerNativeOrder(side) {
    const btn = side === 'BUY'
      ? (document.getElementById('buyMarketBtn') || findNativeButton(/^BUY\b/i))
      : (document.getElementById('sellMarketBtn') || findNativeButton(/^SELL\b/i));
    if (btn && !btn.disabled) {
      btn.click();
      return true;
    }
    return false;
  }

  function triggerNativeCloseAll() {
    const btn = document.getElementById('closeAllBtn') || findNativeButton(/Tutup Semua/i);
    if (btn && !btn.disabled) {
      btn.click();
      return true;
    }
    return false;
  }

  function triggerNativeBeIfEligible(currentBar) {
    if (!state.autoBe || !currentBar) return;
    const api = window.__REPLAY_OPEN_POS_API__;
    if (api && typeof api.getAll === 'function' && typeof api.moveToBe === 'function') {
      const list = api.getAll();
      if (!list.length) return;
      const hi = Number(currentBar.high);
      const lo = Number(currentBar.low);
      const cl = Number(currentBar.close);
      if (!Number.isFinite(hi) || !Number.isFinite(lo) || !Number.isFinite(cl)) return;
      for (const p of list) {
        const entry = Number(p.entryPrice);
        const sl = Number(p.slPrice);
        if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(sl) || sl <= 0) continue;
        const dir = String(p.side || '').toUpperCase();
        const riskDist = Math.abs(entry - sl);
        const beTol = state.pipSize * 0.5;
        const dec = state.decimals;
        if (riskDist < beTol) continue;
        if (dir === 'BUY') {
          if (sl >= entry - beTol) continue;
          if (hi >= entry + riskDist && cl > entry && api.moveToBe(p.id)) {
            logAutopilotAction(`🛡️ AUTO BE 1:1 TERPICU: #${p.id} BUY SL -> ${entry.toFixed(dec)}`);
          }
        } else if (dir === 'SELL') {
          if (sl <= entry + beTol) continue;
          if (lo <= entry - riskDist && cl < entry && api.moveToBe(p.id)) {
            logAutopilotAction(`🛡️ AUTO BE 1:1 TERPICU: #${p.id} SELL SL -> ${entry.toFixed(dec)}`);
          }
        }
      }
      return;
    }
    const pos = getNativeOpenPositionsSummary();
    if (pos.count <= 0) return;

    // Baca SL pips dari input asli Market Replay
    const slInp = document.getElementById('slPipsInput') || Array.from(document.querySelectorAll('input[type="number"]')).find((inp) => {
      const lbl = (inp.previousElementSibling?.textContent || inp.parentElement?.textContent || '').toUpperCase();
      return lbl.includes('SL (PIPS)');
    });
    const slPips = Math.max(10, Number(slInp?.value || 200));
    const targetDist = slPips * state.pipSize;

    // Cek tiap kartu posisi terbuka untuk melihat apakah profit >= 1:1 dan SL belum di entry
    const posItems = Array.from(document.querySelectorAll('button')).filter(
      (b) => !b.closest('#autopilot-replay-deck') && /^BE$/i.test((b.textContent || '').trim())
    );
    // Tombol BE global atau per-posisi
    const beBtn = document.getElementById('beAllBtn') || posItems[0];
    if (!beBtn || beBtn.disabled) return;

    // Periksa teks posisi terbuka untuk entry price & SL price (fallback jika API tidak tersedia)
    const allTexts = Array.from(document.querySelectorAll('div, span')).map((el) => el.textContent || '');
    for (const txt of allTexts) {
      const m = txt.match(/\b(BUY|SELL)\b(?:\s+\d+(?:\.\d+)?\s*(?:lot|lots)?)?[^0-9]{0,24}(\d{1,5}\.\d{1,5})[\s\S]{0,120}?SL[:\s]*(\d{1,5}\.\d{1,5})/i);
      if (m) {
        const dir = m[1].toUpperCase();
        const entry = Number(m[2]);
        const sl = Number(m[3]);
        const beTol = state.pipSize * 0.5;
        const alreadyBe = dir === 'BUY'
          ? (Number.isFinite(sl) && sl > 0 && sl >= entry - beTol)
          : (Number.isFinite(sl) && sl > 0 && sl <= entry + beTol);
        if (alreadyBe) continue;
        const riskDist = (Number.isFinite(sl) && sl > 0 && Math.abs(entry - sl) > beTol) ? Math.abs(entry - sl) : targetDist;
        const reached1to1 = dir === 'BUY'
          ? (Number(currentBar.high) >= entry + riskDist && Number(currentBar.close) > entry)
          : (Number(currentBar.low) <= entry - riskDist && Number(currentBar.close) < entry);
        if (reached1to1) {
          beBtn.click();
          logAutopilotAction(`🛡️ AUTO BE 1:1 TERPICU: SL digeser ke Entry (${entry.toFixed(state.decimals)})`);
          break;
        }
      }
    }
  }

  function logAutopilotAction(msg) {
    const logEl = document.getElementById('ap-live-log');
    if (logEl) {
      logEl.textContent = msg;
    }
  }

  function updateStatusBanner() {
    const stEl = document.getElementById('ap-state-badge');
    if (!stEl) return;
    if (!state.enabled) {
      stEl.textContent = '⏸ Autopilot Nonaktif (Mode Manual)';
      stEl.style.color = '#94a3b8';
      return;
    }
    if (!state.activeSetup) {
      stEl.textContent = `📡 Memantau Jadwal News (Bias Terakhir: ${state.lastResolvedBias}) • Menunggu rilis berita berikutnya...`;
      stEl.style.color = '#38bdf8';
      return;
    }
    const s = state.activeSetup;
    const isSell = s.bias === 'SELL';
    const stepTxt = s.stage === 'WAIT_PULLBACK'
      ? (isSell ? 'Tahap 1/2: Menunggu penutupan candle HIJAU (koreksi)' : 'Tahap 1/2: Menunggu penutupan candle MERAH (koreksi)')
      : (isSell ? 'Tahap 2/2: Koreksi Hijau OK → Menunggu penutupan candle MERAH untuk SELL' : 'Tahap 2/2: Koreksi Merah OK → Menunggu penutupan candle HIJAU untuk BUY');
    stEl.textContent = `🎯 [${s.code} → ${s.bias}] (${fmtWib(s.newsTime)}) • ${stepTxt} (Tunggu: ${s.barsWaited} bar)`;
    stEl.style.color = '#fbbf24';
  }

  // Evaluasi satu candle H4 yang baru saja ditutup pada Market Replay
  function evaluateClosedCandle(closedBar) {
    if (!closedBar || !closedBar.time) return;
    const barTime = normSec(closedBar.time);
    if (barTime <= state.lastProcessedBarTime) return;
    state.lastProcessedBarTime = barTime;

    // 1. Cek Auto BE 1:1 pada bar terbaru
    triggerNativeBeIfEligible(closedBar);

    if (!state.enabled) {
      updateStatusBanner();
      return;
    }

    const barEnd = barTime + state.barSec;
    const open = Number(closedBar.open);
    const close = Number(closedBar.close);
    const isDoji = Math.abs(close - open) < state.pipSize * 0.01;
    const isGreen = !isDoji && close > open;
    const isRed = !isDoji && close < open;

    // 2. Cek apakah ada rilis berita makro (NFP / CPI / FOMC) di dalam rentang candle H4 yang baru ditutup ini
    const allNews = Array.from(state.allNewsMap.values());
    const matchingNews = allNews
      .map((ev) => {
        const tSec = parseEventTimeSec(ev);
        const code = classifyCode(ev);
        const key = (tSec > 0 && ['NFP', 'CPI', 'FOMC'].includes(code))
          ? `${code}_${Math.floor(tSec / 86400)}`
          : (ev.id || `${ev.dateISO || ev.date || ''}_${ev.timeWIB || ev.timeWib || ''}_${code || ev.event || ev.title || ''}`);
        return { raw: ev, tSec, code, key };
      })
      .filter((item) => ['NFP', 'CPI', 'FOMC'].includes(item.code))
      .filter((item) => state.catalystFilter === 'ALL' || item.code === state.catalystFilter)
      .filter((item) => item.tSec >= barTime && item.tSec < barEnd)
      .filter((item) => !state.triggeredNewsIds.has(item.key))
      .sort((a, b) => a.tSec - b.tSec);

    if (matchingNews.length > 0) {
      matchingNews.forEach((it) => state.triggeredNewsIds.add(it.key));
      const latestEv = matchingNews[matchingNews.length - 1];

      const act = parseEventValue(latestEv.raw, 'actual');
      const prev = parseEventValue(latestEv.raw, 'previous');

      // Jawaban #2 & #3: Actual vs Previous; jika sama (netral) ikuti bias sebelumnya
      let bias = state.lastResolvedBias;
      if (Number.isFinite(act) && Number.isFinite(prev) && act !== prev) {
        bias = act > prev ? 'SELL' : 'BUY';
      }
      state.lastResolvedBias = bias;

      // Mulai setup konfirmasi candle baru (menggantikan setup lama yang belum terpicu)
      state.activeSetup = {
        id: latestEv.key,
        code: latestEv.code,
        title: latestEv.raw.event || latestEv.raw.title || latestEv.code,
        newsTime: latestEv.tSec,
        bias,
        stage: 'WAIT_PULLBACK',
        barsWaited: 0,
        actual: latestEv.raw.actual ?? '-',
        previous: latestEv.raw.previous ?? '-'
      };
      logAutopilotAction(`📰 Rilis ${latestEv.code} (Act: ${latestEv.raw.actual ?? '-'} vs Prev: ${latestEv.raw.previous ?? '-'}) → Sinyal ${bias}. Memeriksa penutupan candle...`);
    }

    // 3. Jalankan State Machine Konfirmasi Candle pada closedBar
    if (state.activeSetup) {
      const s = state.activeSetup;
      s.barsWaited += 1;

      // Cek batas kadaluarsa jika user mengaturnya (> 0)
      if (state.maxWaitBars > 0 && s.barsWaited > state.maxWaitBars) {
        logAutopilotAction(`⌛ Sinyal ${s.code} (${s.bias}) kadaluarsa setelah ${state.maxWaitBars} candle H4 tanpa konfirmasi.`);
        state.activeSetup = null;
        updateStatusBanner();
        return;
      }

      if (isDoji) {
        if (state.ignoreDoji) s.barsWaited = Math.max(0, s.barsWaited - 1);
      } else {
        const isSell = s.bias === 'SELL';
        if (s.stage === 'WAIT_PULLBACK') {
          // Untuk SELL butuh penutupan HIJAU dulu; untuk BUY butuh penutupan MERAH dulu
          const pullbackMet = isSell ? isGreen : isRed;
          if (pullbackMet) {
            s.stage = 'WAIT_CONFIRM';
            logAutopilotAction(`✅ [${s.code} ${s.bias}] Koreksi ${isSell ? 'Hijau' : 'Merah'} terkonfirmasi. Menunggu candle ${isSell ? 'Merah' : 'Hijau'} berikutnya untuk entry...`);
          }
        } else if (s.stage === 'WAIT_CONFIRM') {
          // Untuk SELL butuh penutupan MERAH berikutnya; untuk BUY butuh penutupan HIJAU berikutnya
          const confirmMet = isSell ? isRed : isGreen;
          if (confirmMet) {
            const executed = executeAutopilotSignal(s, closedBar);
            if (executed) {
              state.activeSetup = null;
            }
          }
        }
      }
    }

    updateStatusBanner();
  }

  function getLastExecutedFill(fallbackPx) {
    const dec = state.decimals;
    const sigPx = Number(fallbackPx).toFixed(dec);
    try {
      const api = window.__REPLAY_OPEN_POS_API__;
      if (api && typeof api.getAll === 'function') {
        const list = api.getAll();
        if (list.length > 0) {
          const last = list[list.length - 1];
          const px = Number(last.entryPrice);
          if (Number.isFinite(px) && px > 0) {
            const fillPx = px.toFixed(dec);
            const sigNote = Math.abs(px - Number(fallbackPx)) >= state.pipSize * 0.5 ? ` [sinyal ${sigPx}]` : '';
            return { px: fillPx, idLabel: last.id ? `#${last.id} ` : '', sigNote };
          }
        }
      }
    } catch (_) {}
    return { px: sigPx, idLabel: '', sigNote: '' };
  }

  function executeAutopilotSignal(setup, closedBar) {
    const pos = getNativeOpenPositionsSummary();

    if (pos.count > 0) {
      if (state.floatingMode === 'STRICT_SINGLE') {
        logAutopilotAction(`🚫 Skip ${setup.code} ${setup.bias}: Mode Strict 1 Posisi aktif & masih ada posisi floating.`);
        return true; // Selesaikan setup agar tidak berulang
      }

      if (state.floatingMode === 'SMART_SAME_BE') {
        const sameDirFloating = (setup.bias === 'BUY' && pos.hasBuy && !pos.hasSell) ||
                                (setup.bias === 'SELL' && pos.hasSell && !pos.hasBuy);

        if (sameDirFloating) {
          // Koreksi user: Bila berita baru searah (floating BUY & sinyal baru BUY, atau SELL & SELL), buka posisi ke-2!
          const ok = triggerNativeOrder(setup.bias);
          if (ok) {
            const __f = getLastExecutedFill(closedBar.close);
            logAutopilotAction(`🚀 AUTO-ENTRY SEARAH (2x Posisi): ${__f.idLabel}${setup.bias} @ ${__f.px}${__f.sigNote} (${setup.code})`);
            stopAutoJumpIfActive();
          }
          return ok;
        } else {
          // Berlawanan arah: pertahankan posisi yang sudah BE, tutup hanya yang belum BE
          const api = window.__REPLAY_OPEN_POS_API__;
          if (api && typeof api.getAll === 'function' && typeof api.closeById === 'function') {
            const beTol = state.pipSize * 0.5;
            const toClose = api.getAll().filter((p) => {
              const pDir = String(p.side || '').toUpperCase();
              if (pDir === setup.bias) return false;
              const entry = Number(p.entryPrice);
              const sl = Number(p.slPrice);
              const atBe = pDir === 'BUY'
                ? (Number.isFinite(sl) && sl > 0 && sl >= entry - beTol)
                : (Number.isFinite(sl) && sl > 0 && sl <= entry + beTol);
              return !atBe;
            });
            toClose.forEach((p) => api.closeById(p.id, 'AUTOPILOT FLIP'));
            if (toClose.length) {
              logAutopilotAction(`🔄 Tutup ${toClose.length} posisi berlawanan (belum BE), pertahankan yg BE & buka ${setup.bias}...`);
            }
          } else if (!pos.isAtBe) {
            triggerNativeCloseAll();
            logAutopilotAction(`🔄 Tutup posisi berlawanan (belum BE) & buka ${setup.bias} baru...`);
          }
        }
      }
    }

    const ok = triggerNativeOrder(setup.bias);
    if (ok) {
      const __f = getLastExecutedFill(closedBar.close);
      logAutopilotAction(`🚀 AUTO-ENTRY ${__f.idLabel}${setup.bias} @ ${__f.px}${__f.sigNote} • ${setup.code} (${fmtWib(setup.newsTime)})`);
      stopAutoJumpIfActive();
    }
    return ok;
  }

  // Dipanggil saat user menekan +1 Candle atau Play
  function onReplaySingleBarStep(newBar) {
    state.lastSeriesEventAt = Date.now();
    const list = Array.from(state.allCandlesMap.values()).sort((a, b) => a.time - b.time);
    const idx = list.findIndex((c) => c.time === normSec(newBar.time));
    // Candle yang baru saja selesai ditutup adalah candle tepat sebelum bar aktif saat ini
    if (idx >= 0) {
      evaluateClosedCandle(list[idx]);
    }
  }

  // Dipanggil saat setData dipanggil (misal saat Reset, ganti periode, atau Next News)
  function onReplayVisibleBarsUpdated(visibleArr) {
    state.lastSeriesEventAt = Date.now();
    if (!Array.isArray(visibleArr) || visibleArr.length < 2) return;
    const curLen = visibleArr.length;
    const prevLen = state.prevVisibleCount || 0;
    state.prevVisibleCount = curLen;

    // Reset state hanya jika user mundur (-1), menekan Reset, atau ganti periode (jumlah bar menyusut)
    if (prevLen > 0 && curLen < prevLen) {
      state.lastProcessedBarTime = 0;
      state.activeSetup = null;
      state.triggeredNewsIds.clear();
      updateStatusBanner();
      return;
    }

    // Jika user melompat maju beberapa candle sekaligus (misal klik Next News), evaluasi candle tertutup yang terlewati
    const startIdx = prevLen > 1 ? Math.max(0, prevLen - 1) : Math.max(0, curLen - 1);
    for (let i = startIdx; i <= curLen - 1; i++) {
      const bar = visibleArr[i];
      if (bar && normSec(bar.time) > state.lastProcessedBarTime) {
        evaluateClosedCandle(bar);
      }
    }
  }

  function stopAutoJumpIfActive() {
    if (state.isAutoJumping) {
      clearInterval(state.autoJumpTimer);
      state.isAutoJumping = false;
      const btn = document.getElementById('btn-ap-jump-entry');
      if (btn) btn.textContent = '⚡ Lanjut ke Entry Berikutnya';
    }
  }

  // =========================================================================
  // LAB SIMULASI PROBABILITAS (Bandingkan Max Wait, Doji, Mode Floating & BE)
  // =========================================================================
  function runScenarioSimulation(candles, newsEvents, opts) {
    const {
      slPips,
      tpPips,
      autoBe,
      maxWaitBars,
      ignoreDoji,
      floatingMode,
      catalystFilter
    } = opts;

    const pipSize = opts.pipSize || state.pipSize || 0.1;
    const barSec = opts.barSec || state.barSec || 14400;
    let balance = 10000;
    let peak = 10000;
    let maxDdPct = 0;
    let wins = 0, beCount = 0, losses = 0;
    let realizedPips = 0, grossProfitPips = 0, grossLossPips = 0;
    let lastBias = 'BUY';
    let activeSetup = null;
    let openTrades = []; // { side, entry, origSl, sl, tp, beTriggered }
    const usedKeys = new Set();

    const newsByBar = new Map();
    for (const ev of newsEvents) {
      const code = classifyCode(ev);
      if (!['NFP', 'CPI', 'FOMC'].includes(code)) continue;
      if (catalystFilter !== 'ALL' && code !== catalystFilter) continue;
      const tSec = parseEventTimeSec(ev);
      if (tSec > 0) {
        const bucket = Math.floor(tSec / barSec) * barSec;
        if (!newsByBar.has(bucket)) newsByBar.set(bucket, []);
        newsByBar.get(bucket).push({ ev, tSec, code, key: `${code}_${Math.floor(tSec / 86400)}` });
      }
    }

    for (let i = 0; i < candles.length; i++) {
      const bar = candles[i];

      // 1. Update posisi terbuka pada bar ini
      const stillOpen = [];
      for (const tr of openTrades) {
        const isBuy = tr.side === 'BUY';
        const riskDist = slPips * pipSize;
        const beLevel = isBuy ? tr.entry + riskDist : tr.entry - riskDist;

        if (!tr.beTriggered) {
          const hitSl = isBuy ? bar.low <= tr.origSl : bar.high >= tr.origSl;
          const hitBe = autoBe && (isBuy ? bar.high >= beLevel : bar.low <= beLevel);
          const hitTp = isBuy ? bar.high >= tr.tp : bar.low <= tr.tp;

          if (hitSl) {
            losses++;
            balance -= 100;
            realizedPips -= slPips;
            grossLossPips += slPips;
            continue;
          }
          if (hitBe) {
            tr.beTriggered = true;
            tr.sl = tr.entry;
            if (hitTp) {
              wins++;
              balance += (tpPips / slPips) * 100;
              realizedPips += tpPips;
              grossProfitPips += tpPips;
              continue;
            }
            const revSame = isBuy ? bar.close <= tr.entry : bar.close >= tr.entry;
            if (revSame) {
              beCount++;
              continue;
            }
            stillOpen.push(tr);
            continue;
          }
          if (hitTp) {
            wins++;
            balance += (tpPips / slPips) * 100;
            realizedPips += tpPips;
            grossProfitPips += tpPips;
            continue;
          }
          stillOpen.push(tr);
        } else {
          const hitBeExit = isBuy ? bar.low <= tr.entry : bar.high >= tr.entry;
          const hitTp = isBuy ? bar.high >= tr.tp : bar.low <= tr.tp;
          if (hitBeExit) { beCount++; continue; }
          if (hitTp) { wins++; balance += (tpPips / slPips) * 100; realizedPips += tpPips; grossProfitPips += tpPips; continue; }
          stillOpen.push(tr);
        }
      }
      openTrades = stillOpen;
      if (balance > peak) peak = balance;
      const dd = peak > 0 ? ((peak - balance) / peak) * 100 : 0;
      if (dd > maxDdPct) maxDdPct = dd;

      // 2. Cek news di bucket bar ini
      const bKey = Math.floor(bar.time / barSec) * barSec;
      const evs = newsByBar.get(bKey) || [];
      for (const item of evs) {
        if (usedKeys.has(item.key)) continue;
        usedKeys.add(item.key);
        const act = parseEventValue(item.ev, 'actual');
        const prev = parseEventValue(item.ev, 'previous');
        let bias = lastBias;
        if (Number.isFinite(act) && Number.isFinite(prev) && act !== prev) {
          bias = act > prev ? 'SELL' : 'BUY';
        }
        lastBias = bias;
        activeSetup = { bias, stage: 'WAIT_PULLBACK', barsWaited: 0 };
      }

      // 3. Evaluasi konfirmasi candle
      if (activeSetup) {
        const isDoji = Math.abs(bar.close - bar.open) < pipSize * 0.01;
        if (isDoji) {
          if (!ignoreDoji) {
            activeSetup.barsWaited += 1;
            if (maxWaitBars > 0 && activeSetup.barsWaited >= maxWaitBars) activeSetup = null;
          }
          continue;
        }
        activeSetup.barsWaited += 1;
        if (maxWaitBars > 0 && activeSetup.barsWaited > maxWaitBars) {
          activeSetup = null;
          continue;
        }
        const isGreen = bar.close > bar.open;
        const isRed = bar.close < bar.open;
        const isSell = activeSetup.bias === 'SELL';

        if (activeSetup.stage === 'WAIT_PULLBACK') {
          if (isSell ? isGreen : isRed) {
            activeSetup.stage = 'WAIT_CONFIRM';
          }
        } else if (activeSetup.stage === 'WAIT_CONFIRM') {
          if (isSell ? isRed : isGreen) {
            let canOpen = true;
            if (openTrades.length > 0) {
              if (floatingMode === 'STRICT_SINGLE') {
                canOpen = false;
              } else if (floatingMode === 'SMART_SAME_BE') {
                const allSameDir = openTrades.every((t) => t.side === activeSetup.bias);
                if (!allSameDir) {
                  // Tutup posisi berlawanan yang belum BE, pertahankan yang sudah BE
                  const kept = [];
                  for (const t of openTrades) {
                    if (t.beTriggered) {
                      kept.push(t);
                    } else {
                      const diffPips = ((t.side === 'BUY' ? (bar.close - t.entry) : (t.entry - bar.close)) / pipSize);
                      const pnl = (diffPips / slPips) * 100;
                      balance += pnl;
                      realizedPips += diffPips;
                      if (diffPips > 0) { wins++; grossProfitPips += diffPips; } else if (diffPips < 0) { losses++; grossLossPips += Math.abs(diffPips); } else beCount++;
                    }
                  }
                  openTrades = kept;
                }
              }
            }

            if (canOpen) {
              const entry = bar.close;
              const origSl = isSell ? entry + slPips * pipSize : entry - slPips * pipSize;
              const tp = isSell ? entry - tpPips * pipSize : entry + tpPips * pipSize;
              openTrades.push({
                side: activeSetup.bias,
                entry,
                origSl,
                sl: origSl,
                tp,
                beTriggered: false
              });
            }
            activeSetup = null;
          }
        }
      }
    }

    const total = wins + beCount + losses;
    const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
    const nonLoss = total > 0 ? (((wins + beCount) / total) * 100).toFixed(1) : '0.0';
    const netPips = Math.round(realizedPips * 10) / 10;
    const profitFactor = grossLossPips > 0 ? (grossProfitPips / grossLossPips).toFixed(2) : (grossProfitPips > 0 ? '∞' : '0.00');
    return { total, openCount: openTrades.length, wins, beCount, losses, winRate, nonLoss, profitFactor, netPips, maxDdPct: maxDdPct.toFixed(1) };
  }

  function runProbabilityLab() {
    const tbody = document.getElementById('ap-lab-tbody');
    if (!tbody) return;

    const allCandles = Array.from(state.allCandlesMap.values()).sort((a, b) => a.time - b.time);
    const allNews = Array.from(state.allNewsMap.values());
    if (allCandles.length < 100 || allNews.length < 10) {
      tbody.innerHTML = '<tr><td colspan="8" style="padding:12px;text-align:center;color:#f87171;">Data candle/berita belum selesai dimuat. Tunggu 3 detik lalu klik tombol Uji Lab lagi.</td></tr>';
      return;
    }

    // Ambil rentang tahun dari dropdown periode aktif di halaman
    let startYear = 2020, endYear = 2020;
    const labPeriod = document.getElementById('ap-lab-period')?.value || 'ACTIVE';
    if (labPeriod === '2020') { startYear = 2020; endYear = 2020; }
    else if (labPeriod === '2020_2026') { startYear = 2020; endYear = 2026; }
    else if (labPeriod === '2010_2019') { startYear = 2010; endYear = 2019; }
    else if (labPeriod === '2010_2026') { startYear = 2010; endYear = 2026; }
    else {
      const sel = Array.from(document.querySelectorAll('select')).find((s) => !s.closest('#autopilot-replay-deck') && !s.closest('#autopilot-prob-lab') && /20\d{2}/.test(s.options?.[s.selectedIndex]?.text || ''));
      const yrs = (sel?.options?.[sel.selectedIndex]?.text || '').match(/20\d{2}/g);
      if (yrs && yrs.length) {
        startYear = Number(yrs[0]);
        endYear = Number(yrs[yrs.length - 1]);
      }
    }

    const minSec = Math.floor(Date.UTC(startYear, 0, 1) / 1000);
    const maxSec = Math.floor(Date.UTC(endYear, 11, 31, 23, 59, 59) / 1000);
    const subCandles = allCandles.filter((c) => c.time >= minSec - 7 * 86400 && c.time <= maxSec + 30 * 86400);
    const subNews = allNews.filter((ev) => {
      const t = parseEventTimeSec(ev);
      return t >= minSec && t <= maxSec;
    });

    const slInp = document.getElementById('slPipsInput') || Array.from(document.querySelectorAll('input[type="number"]')).find((i) => (i.parentElement?.textContent || '').includes('SL (PIPS)'));
    const tpInp = document.getElementById('tpPipsInput') || Array.from(document.querySelectorAll('input[type="number"]')).find((i) => (i.parentElement?.textContent || '').includes('TP (PIPS)'));
    const slPips = Math.max(10, Number(slInp?.value || 200));
    const tpPips = Math.max(10, Number(tpInp?.value || 400));

    const scenarios = [
      { name: '1. Standar Anda (Tanpa Batas, Doji Normal, Smart 2x Searah, BE 1:1)', maxWaitBars: 0, ignoreDoji: false, floatingMode: 'SMART_SAME_BE', autoBe: true },
      { name: '2. Tanpa Auto BE (RR Murni, Tanpa Batas, Smart 2x Searah)', maxWaitBars: 0, ignoreDoji: false, floatingMode: 'SMART_SAME_BE', autoBe: false },
      { name: '3. Uji Batas Kadaluarsa: Maks 6 Candle H4 (24 Jam)', maxWaitBars: 6, ignoreDoji: false, floatingMode: 'SMART_SAME_BE', autoBe: true },
      { name: '4. Uji Batas Kadaluarsa: Maks 12 Candle H4 (48 Jam)', maxWaitBars: 12, ignoreDoji: false, floatingMode: 'SMART_SAME_BE', autoBe: true },
      { name: '5. Uji Batas Kadaluarsa: Maks 18 Candle H4 (72 Jam)', maxWaitBars: 18, ignoreDoji: false, floatingMode: 'SMART_SAME_BE', autoBe: true },
      { name: '6. Uji Filter Doji (Abaikan Candle Open == Close)', maxWaitBars: 0, ignoreDoji: true, floatingMode: 'SMART_SAME_BE', autoBe: true },
      { name: '7. Uji Strict 1 Posisi (Tahan Entry Baru Saat Floating)', maxWaitBars: 0, ignoreDoji: false, floatingMode: 'STRICT_SINGLE', autoBe: true },
      { name: '8. Kombinasi Optimal (Maks 12 Bar + Filter Doji + Smart BE)', maxWaitBars: 12, ignoreDoji: true, floatingMode: 'SMART_SAME_BE', autoBe: true }
    ];

    tbody.innerHTML = scenarios.map((sc) => {
      const r = runScenarioSimulation(subCandles, subNews, Object.assign({}, sc, {
        slPips,
        tpPips,
        pipSize: state.pipSize,
        barSec: state.barSec,
        catalystFilter: state.catalystFilter
      }));
      const netColor = r.netPips >= 0 ? '#22c55e' : '#ef4444';
      return `
        <tr style="border-bottom:1px solid #1e293b;">
          <td style="padding:8px 10px;color:#f8fafc;font-weight:700;">${sc.name}</td>
          <td style="padding:8px 10px;text-align:center;">${r.total}${r.openCount ? ` <span style="color:#38bdf8;font-size:10px;">(+${r.openCount})</span>` : ''}</td>
          <td style="padding:8px 10px;text-align:center;color:#cbd5e1;">${r.wins}W / ${r.beCount}BE / ${r.losses}L</td>
          <td style="padding:8px 10px;text-align:center;font-weight:800;color:#22c55e;">${r.winRate}%</td>
          <td style="padding:8px 10px;text-align:center;font-weight:800;color:#fbbf24;">${r.nonLoss}%</td>
          <td style="padding:8px 10px;text-align:center;font-weight:700;color:#e2e8f0;">${r.profitFactor}</td>
          <td style="padding:8px 10px;text-align:right;font-weight:800;color:${netColor};">${r.netPips >= 0 ? '+' : ''}${r.netPips} pips</td>
          <td style="padding:8px 10px;text-align:right;color:#f87171;">${r.maxDdPct}%</td>
        </tr>
      `;
    }).join('');
  }

  // =========================================================================
  // MOUNT UI RINGKAS: AUTOPILOT CONTROL BAR + PROBABILITY LAB
  // =========================================================================
  function mountAutopilotUI() {
    if (!document.body || document.getElementById('autopilot-replay-deck')) return;

    // 1. Panel Kontrol Autopilot Visual tepat di atas #replayChartWrap (di luar kotak chart)
    const deck = document.createElement('section');
    deck.id = 'autopilot-replay-deck';
    deck.style.cssText = 'box-sizing:border-box;width:100%;max-width:1200px;margin:10px auto;padding:0 12px;font-family:system-ui,-apple-system,sans-serif;color:#e2e8f0;';
    deck.innerHTML = `
      <div style="box-sizing:border-box;width:100%;background:#0f172a;border:1px solid #f59e0b;border-radius:12px;padding:11px;box-shadow:0 8px 20px rgba(0,0,0,0.3);overflow:hidden;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <label style="display:inline-flex;align-items:center;gap:6px;background:#1e293b;border:1px solid #f59e0b;padding:6px 9px;border-radius:8px;cursor:pointer;">
              <input id="ap-toggle-enabled" type="checkbox" checked style="width:15px;height:15px;accent-color:#f59e0b;" />
              <span style="font-size:11px;font-weight:900;color:#fbbf24;">🤖 AUTOPILOT AKTIF</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:6px;background:#1e293b;border:1px solid #38bdf8;padding:6px 9px;border-radius:8px;cursor:pointer;">
              <input id="ap-toggle-autobe" type="checkbox" checked style="width:15px;height:15px;accent-color:#38bdf8;" />
              <span style="font-size:11px;font-weight:800;color:#38bdf8;">🛡️ Auto BE (1:1)</span>
            </label>
          </div>
          <button id="btn-ap-jump-entry" type="button"
            style="width:100%;max-width:260px;background:#f59e0b;border:1px solid #fbbf24;color:#0f172a;padding:8px 12px;border-radius:8px;font-size:12px;font-weight:900;cursor:pointer;">
            ⚡ Lanjut ke Entry Berikutnya
          </button>
        </div>

        <div id="ap-state-badge" style="font-size:11px;line-height:1.4;font-weight:800;color:#38bdf8;background:#020617;border:1px solid #1e293b;border-radius:8px;padding:7px 9px;margin-bottom:8px;word-break:break-word;">
          📡 Memantau Jadwal News (Actual vs Previous) • Tekan Play / +1 Candle / Lanjut ke Entry Berikutnya
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-bottom:8px;">
          <div>
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;">Filter Berita USD</label>
            <select id="ap-sel-catalyst" style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:7px;padding:6px 7px;font-size:11px;font-weight:700;">
              <option value="ALL">SEMUA (NFP + CPI + FOMC)</option>
              <option value="NFP">NFP Saja</option>
              <option value="CPI">CPI Saja</option>
              <option value="FOMC">FOMC / Suku Bunga</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;">Aturan Posisi Floating</label>
            <select id="ap-sel-floating" style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:7px;padding:6px 7px;font-size:11px;font-weight:700;">
              <option value="SMART_SAME_BE">Smart: 2x Searah + BE-Unlock</option>
              <option value="STRICT_SINGLE">Strict 1 Posisi Aktif</option>
              <option value="UNLIMITED_STACK">Bebas Tumpuk Semua</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:10px;color:#94a3b8;margin-bottom:3px;">Batas Kadaluarsa (0=Bebas)</label>
            <input id="ap-inp-maxwait" type="number" value="0" min="0" max="200"
              style="width:100%;box-sizing:border-box;background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:7px;padding:6px 7px;font-size:11px;font-weight:700;" />
          </div>
          <div style="display:flex;align-items:flex-end;">
            <label style="display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;background:#020617;border:1px solid #334155;border-radius:7px;padding:6px 8px;width:100%;cursor:pointer;font-size:11px;font-weight:700;color:#cbd5e1;">
              <input id="ap-toggle-doji" type="checkbox" checked style="width:14px;height:14px;accent-color:#22c55e;" />
              Abaikan Doji
            </label>
          </div>
        </div>

        <div id="ap-live-log" style="font-size:11px;line-height:1.4;color:#94a3b8;word-break:break-word;">
          Log Autopilot: Siap mengeksekusi sinyal konfirmasi penutupan candle H4 langsung ke chart Replay.
        </div>
      </div>
    `;

    // Pasang DI LUAR & tepat di atas #replayChartWrap agar tidak merusak dimensi grafik
    const chartWrap = document.getElementById('replayChartWrap') || document.getElementById('replayChart');
    const outerCard = chartWrap ? (chartWrap.closest('section, .card, .panel') || chartWrap) : null;
    if (outerCard && outerCard.parentElement) {
      outerCard.parentElement.insertBefore(deck, outerCard);
    } else {
      (document.querySelector('main') || document.body).prepend(deck);
    }

    // 2. Panel Lab Simulasi Probabilitas di bagian bawah halaman
    const lab = document.createElement('section');
    lab.id = 'autopilot-prob-lab';
    lab.style.cssText = 'max-width:1200px;margin:14px auto 34px;padding:0 12px;font-family:system-ui,-apple-system,sans-serif;color:#e2e8f0;';
    lab.innerHTML = `
      <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <div>
            <div style="font-size:13px;font-weight:800;color:#f8fafc;">🧪 LAB UJI PROBABILITAS (PERBANDINGAN BATAS KADALUARSA, DOJI & AUTO BE)</div>
            <div style="font-size:11px;color:#94a3b8;">Menguji apakah batas waktu tunggu candle, filter Doji, atau mode floating meningkatkan Win Rate strategi konfirmasi candle Anda.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <select id="ap-lab-period" style="background:#020617;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:6px 9px;font-size:12px;font-weight:700;">
              <option value="ACTIVE">Periode Replay Aktif</option>
              <option value="2020">Tahun 2020</option>
              <option value="2020_2026">2020–2026</option>
              <option value="2010_2019">2010–2019</option>
              <option value="2010_2026">2010–2026 (Full 17 Thn)</option>
            </select>
            <button id="btn-ap-run-lab" type="button"
              style="background:#0284c7;border:1px solid #38bdf8;color:#fff;padding:6px 12px;border-radius:8px;font-size:12px;font-weight:800;cursor:pointer;">
              📊 Bandingkan Probabilitas
            </button>
          </div>
        </div>
        <div style="overflow-x:auto;border:1px solid #1e293b;border-radius:9px;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;text-align:left;white-space:nowrap;">
            <thead style="background:#020617;color:#94a3b8;">
              <tr>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;">Skenario Filter</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:center;">Trade</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:center;">Rincian</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:center;">Win Rate</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:center;">Non-Loss</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:center;">PF</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:right;">Net Pips</th>
                <th style="padding:8px 10px;border-bottom:1px solid #1e293b;text-align:right;">Max DD</th>
              </tr>
            </thead>
            <tbody id="ap-lab-tbody" style="background:#0f172a;">
              <tr><td colspan="8" style="padding:14px;text-align:center;color:#64748b;">Klik "📊 Bandingkan Probabilitas" untuk melihat perbandingan hasil tiap filter.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
    (document.querySelector('main') || document.body).appendChild(lab);

    // Event bindings
    document.getElementById('ap-toggle-enabled')?.addEventListener('change', (e) => {
      state.enabled = e.target.checked;
      updateStatusBanner();
    });
    document.getElementById('ap-toggle-autobe')?.addEventListener('change', (e) => {
      state.autoBe = e.target.checked;
    });
    document.getElementById('ap-sel-catalyst')?.addEventListener('change', (e) => {
      state.catalystFilter = e.target.value;
    });
    document.getElementById('ap-sel-floating')?.addEventListener('change', (e) => {
      state.floatingMode = e.target.value;
    });
    document.getElementById('ap-inp-maxwait')?.addEventListener('change', (e) => {
      state.maxWaitBars = Math.max(0, Number(e.target.value || 0));
    });
    document.getElementById('ap-toggle-doji')?.addEventListener('change', (e) => {
      state.ignoreDoji = e.target.checked;
    });

    // Tombol cepat: maju otomatis +1 candle demi +1 candle sampai Autopilot mengeksekusi entry berikutnya
    document.getElementById('btn-ap-jump-entry')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (state.isAutoJumping) {
        stopAutoJumpIfActive();
        return;
      }
      const stepBtn = document.getElementById('stepNextBtn') || findNativeButton(/\+1\s*Candle/i);
      if (!stepBtn) {
        alert('Tombol +1 Candle tidak ditemukan di halaman.');
        return;
      }
      state.enabled = true;
      const cb = document.getElementById('ap-toggle-enabled');
      if (cb) cb.checked = true;

      window.__AP_STOP_AUTO_JUMP__ = stopAutoJumpIfActive;
      state.isAutoJumping = true;
      btn.textContent = '⏸ Hentikan Lompatan';
      let steps = 0;
      state.autoJumpTimer = setInterval(() => {
        steps++;
        const bcText = document.getElementById('barCounter')?.textContent || '';
        const bcMatch = bcText.match(/(\d+)\s*\/\s*(\d+)/);
        const atRangeEnd = bcMatch && Number(bcMatch[2]) > 0 && Number(bcMatch[1]) >= Number(bcMatch[2]);
        if (stepBtn.disabled || atRangeEnd || steps > 600) {
          stopAutoJumpIfActive();
          return;
        }
        stepBtn.click();
      }, 65);
    });

    document.getElementById('btn-ap-run-lab')?.addEventListener('click', runProbabilityLab);
  }

  
  // Watcher cadangan langsung pada indikator waktu & counter replay (mis. "325 / 1684")
  let __lastObservedBarIdx = -1;
  function syncFromReplayClockDom() {
    const bodyTxt = document.body ? document.body.innerText : '';
    const barElTxt = document.getElementById('barCounter')?.textContent || '';
    const clockElTxt = document.getElementById('simClock')?.textContent || '';
    const mCounter = (barElTxt || bodyTxt).match(/\b(\d+)\s*\/\s*(\d{3,5})\b/);
    const mClock = clockElTxt.match(/(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*WIB/)
      || bodyTxt.match(/WAKTU:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*WIB/);
    if (!mCounter && !mClock) return;

    const curIdx = mCounter ? Number(mCounter[1]) : -1;
    if (curIdx > 0 && __lastObservedBarIdx > 0 && curIdx < __lastObservedBarIdx) {
      state.lastProcessedBarTime = 0;
      state.activeSetup = null;
      state.triggeredNewsIds.clear();
      updateStatusBanner();
    }
    if (curIdx > 0) __lastObservedBarIdx = curIdx;

    if (mClock && state.allCandlesMap.size > 0 && Date.now() - (state.lastSeriesEventAt || 0) >= 500) {
      const tz = '+07:00';
      const activeMs = Date.parse(`${mClock[1]}T${mClock[2]}:00${tz}`);
      if (!Number.isNaN(activeMs)) {
        const activeSec = Math.floor(activeMs / 1000);
        const sorted = Array.from(state.allCandlesMap.values()).sort((a, b) => a.time - b.time);
        const idx = sorted.findIndex((c) => c.time >= activeSec);
        if (idx >= 0) {
          const endIdx = sorted[idx].time === activeSec ? idx : idx - 1;
          const start = Math.max(0, endIdx - 6);
          for (let j = start; j <= endIdx; j++) {
            if (sorted[j].time > state.lastProcessedBarTime) {
              evaluateClosedCandle(sorted[j]);
            }
          }
        }
      }
    }
  }
  setInterval(syncFromReplayClockDom, 120);

  window.addEventListener('DOMContentLoaded', mountAutopilotUI);
  setInterval(mountAutopilotUI, 350);
})();
