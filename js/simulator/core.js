// === BOOT SAVED PERIOD RANGE HELPER ===
window.__GET_INITIAL_SAVED_RANGE__ = function () {
  const fallback = { startIso: '2024-01-01', endIso: '2026-12-15', rangeText: '01/01/2024 - 15/12/2026' };
  try {
    const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
    const locksRaw = localStorage.getItem('xau_session_calendar_lock_v3');
    const locks = locksRaw ? JSON.parse(locksRaw) : {};
    if (activeId && locks && locks[activeId] && locks[activeId].startIso && locks[activeId].endIso) {
      const lk = locks[activeId];
      const s = lk.startIso.split('-');
      const e = lk.endIso.split('-');
      return {
        startIso: lk.startIso,
        endIso: lk.endIso,
        rangeText: lk.rangeText || `${s[2]}/${s[1]}/${s[0]} - ${e[2]}/${e[1]}/${e[0]}`
      };
    }
    const sesRaw = localStorage.getItem('xau_replay_isolated_sessions_v1');
    const list = sesRaw ? JSON.parse(sesRaw) : [];
    const ses = Array.isArray(list) ? list.find((item) => item.id === activeId) : null;
    if (ses) {
      if (ses.appliedStartIso && ses.appliedEndIso && ses.appliedStartIso !== '2009-12-25') {
        const s = ses.appliedStartIso.split('-');
        const e = ses.appliedEndIso.split('-');
        return {
          startIso: ses.appliedStartIso,
          endIso: ses.appliedEndIso,
          rangeText: ses.savedRangeText || `${s[2]}/${s[1]}/${s[0]} - ${e[2]}/${e[1]}/${e[0]}`
        };
      }
      const yrMatch = String(ses.name || '').match(/\b(201\d|202[0-6])\b/);
      if (yrMatch) {
        const yr = yrMatch[1];
        return {
          startIso: `${yr}-01-01`,
          endIso: `${yr}-12-31`,
          rangeText: `01/01/${yr} - 31/12/${yr}`
        };
      }
    }
  } catch (_) {}
  return fallback;
};
// === END BOOT SAVED PERIOD RANGE HELPER ===

let INITIAL_BALANCE = 10000;
    const INSTRUMENT_CONFIGS = {
      XAUUSD: { code: 'XAUUSD', label: 'XAU/USD', pipSize: 0.1, decimals: 2, pipValuePerLot: 10, defaultSl: 200, defaultTp: 400, altTp: 600, slStep: 10, slMin: 10, liveSource: 'Swissquote Spot XAU/USD' },
      EURUSD: { code: 'EURUSD', label: 'EUR/USD', pipSize: 0.0001, decimals: 5, pipValuePerLot: 10, defaultSl: 25, defaultTp: 50, altTp: 75, slStep: 1, slMin: 1, liveSource: 'Swissquote Spot EUR/USD' }
    };
    function resolveSimPair(raw) {
      const clean = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
      return clean === 'EURUSD' ? 'EURUSD' : 'XAUUSD';
    }
    function getInitialSavedPair() {
      try {
        const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
        const sesRaw = localStorage.getItem('xau_replay_isolated_sessions_v1');
        const list = sesRaw ? JSON.parse(sesRaw) : [];
        const ses = Array.isArray(list) ? list.find((item) => item.id === activeId) : null;
        if (ses && ses.instrument) return resolveSimPair(ses.instrument);
        if (ses && Array.isArray(ses.closedTrades) && ses.closedTrades[0]?.instrument) return resolveSimPair(ses.closedTrades[0].instrument);
        if (ses && Array.isArray(ses.closedTrades) && Number(ses.closedTrades[0]?.entryPrice) > 0 && Number(ses.closedTrades[0]?.entryPrice) < 50) return 'EURUSD';
        const saved = localStorage.getItem('mbt_replay_pair_v1');
        if (saved) return resolveSimPair(saved);
      } catch (_) {}
      return 'XAUUSD';
    }
    const ORDER_PREFS_KEY = 'mbt_sim_order_prefs_v1';
    function loadOrderPrefsMap() {
      try {
        const raw = localStorage.getItem(ORDER_PREFS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } catch (_) {
        return {};
      }
    }
    function getOrderPrefsForPair(pairCode) {
      const code = resolveSimPair(pairCode);
      const map = loadOrderPrefsMap();
      const item = map[code];
      return (item && typeof item === 'object') ? item : null;
    }
    function saveOrderPrefsForPair(pairCode, patch) {
      try {
        const code = resolveSimPair(pairCode);
        const map = loadOrderPrefsMap();
        const prev = (map[code] && typeof map[code] === 'object') ? map[code] : {};
        map[code] = { ...prev, ...patch };
        localStorage.setItem(ORDER_PREFS_KEY, JSON.stringify(map));
      } catch (_) {}
    }
    function syncOrderChipsActiveState(cfg, slVal, tpVal, lotVal) {
      document.querySelectorAll('[data-rr]').forEach((chip) => {
        const parts = String(chip.dataset.rr || '').split(',').map(Number);
        const match = Number(slVal) === parts[0] && Number(tpVal) === parts[1];
        chip.classList.toggle('active', match);
      });
      document.querySelectorAll('[data-lot]').forEach((chip) => {
        const match = Math.abs(Number(chip.dataset.lot) - Number(lotVal)) < 1e-6;
        chip.classList.toggle('active', match);
      });
    }
    function getInstCfg(code) {
      return INSTRUMENT_CONFIGS[resolveSimPair(code || activeInstrument)];
    }
    function fmtPx(val, code) {
      const num = Number(val);
      if (!Number.isFinite(num)) return '-';
      return num.toFixed(getInstCfg(code).decimals);
    }
    function roundPx(val, code) {
      const num = Number(val);
      if (!Number.isFinite(num)) return 0;
      return Number(num.toFixed(getInstCfg(code).decimals));
    }
    let activeInstrument = getInitialSavedPair();
    let PIP_SIZE = getInstCfg(activeInstrument).pipSize;
    let PRICE_DECIMALS = getInstCfg(activeInstrument).decimals;
    let PIP_VALUE_PER_LOT = getInstCfg(activeInstrument).pipValuePerLot;
    const STORAGE_KEY = 'mbt_replay_persistent_journal_v1';
    const pairCandleMaps = { XAUUSD: new Map(), EURUSD: new Map() };
    const pairFetchedRanges = { XAUUSD: [], EURUSD: [] };
    let __xauArchiveLoaded = false;
    let __isFetchingPairData = false;
    let __pairFetchSeq = 0;

    let rawArchiveCandles = [];
    let rawArchiveEvents = [];
    let allCandles = [];
    let allEvents = [];
    let activeNewsCatFilter = 'ALL';
    let currentIndex = 0;
    let rangeStartCursor = 0;
    let playTimer = null;

    let isLiveMode = false;
    let liveLoopTimer = null;
    let liveSeq = 0;
    let latestQuote = { bid: null, ask: null, mid: null, source: getInstCfg(activeInstrument).liveSource };

    let stateHistoryStack = [];
    let cloudSyncTimer = null;

    let balance = INITIAL_BALANCE;
    let peakEquity = INITIAL_BALANCE;
    let maxDrawdownPct = 0;
    let equityHistory = [INITIAL_BALANCE];
    let openPositions = [];
    let closedTrades = [];
    let nextOrderId = 1;

    const TODAY_ISO = (window.__GET_INITIAL_SAVED_RANGE__ ? window.__GET_INITIAL_SAVED_RANGE__().endIso : '2026-12-15');
    let appliedStartIso = (window.__GET_INITIAL_SAVED_RANGE__ ? window.__GET_INITIAL_SAVED_RANGE__().startIso : '2024-01-01');
    let appliedEndIso = TODAY_ISO;

    let tempStartIso = appliedStartIso;
    let tempEndIso = appliedEndIso;
    let pickStep = 0;
    let leftViewYear = 2024;
    let leftViewMonth = 0;
    let rightViewYear = 2026;
    let rightViewMonth = 11;

    const MONTH_NAMES_ID = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];

    const chartEl = document.getElementById('replayChart');
    const wibCrosshairFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit', month: 'short', year: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
    const wibTickFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit', hour12: false
    });

    const chart = LightweightCharts.createChart(chartEl, {
      layout: { background: { color: '#060a12' }, textColor: '#94a3b8' },
      grid: { vertLines: { color: 'rgba(148,163,184,0.08)' }, horzLines: { color: 'rgba(148,163,184,0.08)' } },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
      localization: {
        timeFormatter: (unixSec) => wibCrosshairFmt.format(new Date(unixSec * 1000)).replace(',', '') + ' WIB'
      },
      rightPriceScale: { borderColor: 'rgba(148,163,184,0.2)' },
      timeScale: {
        borderColor: 'rgba(148,163,184,0.2)',
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (unixSec) => wibTickFmt.format(new Date(unixSec * 1000)).replace(',', '')
      }
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceFormat: {
        type: 'price',
        precision: PRICE_DECIMALS,
        minMove: Number((1 / Math.pow(10, PRICE_DECIMALS)).toFixed(PRICE_DECIMALS))
      }
    });

    function mergePairRanges(ranges) {
      if (!ranges.length) return [];
      const sorted = ranges.slice().sort((a, b) => a.startSec - b.startSec);
      const out = [{ startSec: sorted[0].startSec, endSec: sorted[0].endSec }];
      for (let i = 1; i < sorted.length; i++) {
        const last = out[out.length - 1];
        if (sorted[i].startSec <= last.endSec + 172800) {
          last.endSec = Math.max(last.endSec, sorted[i].endSec);
        } else {
          out.push({ startSec: sorted[i].startSec, endSec: sorted[i].endSec });
        }
      }
      return out;
    }

    function recordPairRange(pair, startSec, endSec) {
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) return;
      pairFetchedRanges[pair].push({ startSec, endSec });
      pairFetchedRanges[pair] = mergePairRanges(pairFetchedRanges[pair]);
    }

    function isPairRangeCovered(pair, startSec, endSec) {
      if (pair === 'XAUUSD') return __xauArchiveLoaded;
      const nowSafe = Math.floor(Date.now() / 1000) - 86400;
      const reqEnd = Math.min(endSec, nowSafe);
      if (reqEnd <= startSec) return true;
      return pairFetchedRanges[pair].some((r) => r.startSec <= startSec + 172800 && r.endSec >= reqEnd);
    }

    function syncInstrumentUi(resetInputs = false) {
      const cfg = getInstCfg(activeInstrument);
      const sel = document.getElementById('replayPairSelect');
      if (sel && sel.value !== cfg.code) sel.value = cfg.code;

      const brand = document.querySelector('header .brand');
      if (brand) brand.textContent = `⚡ ${cfg.code} REPLAY PRO`;
      document.title = `${cfg.code} Real-Time & Market Replay Pro — Macro Backtest Terminal`;

      try {
        candleSeries.applyOptions({
          priceFormat: {
            type: 'price',
            precision: cfg.decimals,
            minMove: Number((1 / Math.pow(10, cfg.decimals)).toFixed(cfg.decimals))
          }
        });
        chart.priceScale('right').applyOptions({ autoScale: true, scaleMargins: { top: 0.24, bottom: 0.14 } });
      } catch (_) {}

      const slEl = document.getElementById('slPipsInput');
      const tpEl = document.getElementById('tpPipsInput');
      const lotEl = document.getElementById('lotInput');
      const savedPrefs = getOrderPrefsForPair(cfg.code);
      if (slEl) {
        slEl.min = String(cfg.slMin);
        slEl.step = String(cfg.slStep);
        if (resetInputs) {
          const savedSl = Number(savedPrefs?.sl);
          slEl.value = (Number.isFinite(savedSl) && savedSl >= cfg.slMin)
            ? String(savedSl)
            : String(cfg.defaultSl);
        }
      }
      if (tpEl) {
        tpEl.min = String(cfg.slMin);
        tpEl.step = String(cfg.slStep);
        if (resetInputs) {
          const savedTp = Number(savedPrefs?.tp);
          tpEl.value = (Number.isFinite(savedTp) && savedTp >= cfg.slMin)
            ? String(savedTp)
            : String(cfg.defaultTp);
        }
      }
      if (resetInputs && lotEl) {
        const savedLot = Number(savedPrefs?.lot);
        if (Number.isFinite(savedLot) && savedLot >= 0.01) {
          lotEl.value = savedLot.toFixed(2);
        }
      }
      const rrChips = document.querySelectorAll('[data-rr]');
      if (rrChips[0]) {
        rrChips[0].dataset.rr = cfg.defaultSl + ',' + cfg.defaultTp;
        rrChips[0].textContent = '1:2 (' + cfg.defaultSl + '/' + cfg.defaultTp + ')';
      }
      if (rrChips[1]) {
        rrChips[1].dataset.rr = cfg.defaultSl + ',' + cfg.altTp;
        rrChips[1].textContent = '1:3 (' + cfg.defaultSl + '/' + cfg.altTp + ')';
      }
      syncOrderChipsActiveState(cfg, slEl ? slEl.value : '', tpEl ? tpEl.value : '', lotEl ? lotEl.value : '');
      const __nl = document.getElementById('chartNewsLabelLayer');
      if (__nl) __nl.innerHTML = '';
      const badge = document.getElementById('dataSourceBadge');
      if (badge && !isLiveMode) badge.textContent = `DUKASCOPY ${cfg.label} H4`;
    }

    async function fetchPairCandles(pair, startIso, endIso, jumpToStart = true) {
      const cfg = getInstCfg(pair);
      const mySeq = ++__pairFetchSeq;
      __isFetchingPairData = true;
      const clockEl = document.getElementById('simClock');
      if (clockEl) clockEl.textContent = `Mengunduh data asli Dukascopy ${cfg.label} H4...`;
      try {
        const url = pair === 'XAUUSD'
          ? '/api/xau-strategy?startYear=2010&endYear=2026'
          : `/api/replay-candles?instrument=EURUSD&timeframe=H4&startDate=${encodeURIComponent(startIso)}&endDate=${encodeURIComponent(endIso)}`;
        const res = await fetch(url);
        const json = await res.json();
        if (mySeq !== __pairFetchSeq) return;
        if (!res.ok || (pair === 'EURUSD' && !json.ok)) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        const rawList = Array.isArray(json.candles)
          ? json.candles
          : collectArraysFromPayload(json).rawCandles;
        const cMap = pairCandleMaps[pair];
        for (const item of rawList) {
          const norm = normalizeCandle(item);
          if (norm) cMap.set(norm.time, norm);
        }
        if (pair === 'XAUUSD' && cMap.size > 0) {
          __xauArchiveLoaded = true;
        } else if (pair === 'EURUSD' && rawList.length > 0) {
          const sSec = Math.floor(Date.parse(`${startIso}T00:00:00+07:00`) / 1000);
          const eSec = Math.min(Math.floor(Date.now() / 1000), Math.floor(Date.parse(`${endIso}T23:59:59+07:00`) / 1000));
          recordPairRange('EURUSD', sSec, eSec);
        }
        if (activeInstrument === pair) {
          rawArchiveCandles = Array.from(cMap.values()).sort((a, b) => a.time - b.time);
          __isFetchingPairData = false;
          applySelectedDateRange(jumpToStart);
          if (allCandles.length > 0) {
            showToast(`Siap! ${cfg.label} — ${allCandles.length} candle H4 dimuat.`);
          } else {
            showToast(`Data ${cfg.label} kosong pada rentang ini.`, true);
          }
          return;
        }
      } catch (err) {
        if (mySeq === __pairFetchSeq) {
          if (clockEl) clockEl.textContent = `Gagal memuat ${cfg.label}: ${err.message}`;
          showToast(`Gagal memuat data ${cfg.label}: ${err.message}`, true);
        }
      } finally {
        if (mySeq === __pairFetchSeq) __isFetchingPairData = false;
      }
    }

    function setActiveInstrument(rawCode, opts = {}) {
      const next = resolveSimPair(rawCode);
      const fromSession = Boolean(opts.fromSession);
      const prev = activeInstrument;
      if (!fromSession && next === prev) return true;

      if (!fromSession && !window.__IS_APPLYING_SESSION__) {
        if (openPositions.length > 0 || closedTrades.length > 0) {
          const nextCfg = getInstCfg(next);
          const parts = [];
          if (openPositions.length > 0) parts.push(`${openPositions.length} posisi aktif akan ditutup`);
          if (closedTrades.length > 0) parts.push(`${closedTrades.length} transaksi jurnal akan direset ke saldo awal`);
          const ok = window.confirm(
            `Pindah pair ke ${nextCfg.label}?\n\n• ${parts.join('\n• ')}\n\nSupaya hasil XAU/USD & EUR/USD tidak bercampur. (Gunakan "+ Buat backtest" jika ingin menyimpan sesi ini.)`
          );
          if (!ok) {
            const sel = document.getElementById('replayPairSelect');
            if (sel) sel.value = prev;
            return false;
          }
        }
        openPositions.forEach(clearPriceLines);
        openPositions = [];
        closedTrades = [];
        balance = INITIAL_BALANCE;
        peakEquity = INITIAL_BALANCE;
        maxDrawdownPct = 0;
        equityHistory = [INITIAL_BALANCE];
        stateHistoryStack = [];
      }

      stopPlayback();
      stopLiveMode();

      activeInstrument = next;
      const cfg = getInstCfg(next);
      PIP_SIZE = cfg.pipSize;
      PRICE_DECIMALS = cfg.decimals;
      PIP_VALUE_PER_LOT = cfg.pipValuePerLot;
      latestQuote = { bid: null, ask: null, mid: null, source: cfg.liveSource };
      if (!fromSession) {
        try { localStorage.setItem('mbt_replay_pair_v1', next); } catch (_) {}
      }

      rawArchiveCandles = Array.from(pairCandleMaps[next].values()).sort((a, b) => a.time - b.time);
      const pairChanged = prev !== next;
      if (pairChanged) {
        allCandles = [];
        currentIndex = 0;
        try { candleSeries.setData([]); } catch (_) {}
      }

      syncInstrumentUi(pairChanged || !opts.keepInputs);

      if (!fromSession) {
        updateAnalytics();
        persistJournalNow(false);
        applySelectedDateRange(true);
      }
      return true;
    }

    syncInstrumentUi(true);
    const __pairSelEl = document.getElementById('replayPairSelect');
    if (__pairSelEl) {
      __pairSelEl.value = activeInstrument;
      __pairSelEl.addEventListener('change', () => {
        setActiveInstrument(__pairSelEl.value, { fromSession: false });
      });
    }

    window.addEventListener('resize', () => {
      chart.resize(chartEl.clientWidth, chartEl.clientHeight);
      drawEquityCurve();
    });

    function showToast(msg, isError = false) {
      const t = document.createElement('div');
      t.className = 'toast';
      if (isError) { t.style.background = '#ef4444'; t.style.color = '#fff'; }
      t.textContent = msg;
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 2600);
    }

    function isoToDisplay(iso) {
      const [y, m, d] = iso.split('-');
      return `${d}/${m}/${y}`;
    }

    function updateRangeTriggerLabel() {
      document.getElementById('activeRangeLabel').textContent =
        `📅 ${isoToDisplay(appliedStartIso)} – ${isoToDisplay(appliedEndIso)}`;
    }

    // --- Dual-Calendar Date Range Picker Logic ---
    function initCalendarSelects() {
      const pairs = [
        ['leftMonthSel', 'leftYearSel'],
        ['rightMonthSel', 'rightYearSel']
      ];
      for (const [mId, yId] of pairs) {
        const mSel = document.getElementById(mId);
        const ySel = document.getElementById(yId);
        mSel.innerHTML = MONTH_NAMES_ID.map((name, idx) => `<option value="${idx}">${name}</option>`).join('');
        let yrs = '';
        for (let y = 2010; y <= 2026; y++) {
          yrs += `<option value="${y}">${y}</option>`;
        }
        ySel.innerHTML = yrs;
      }

      document.getElementById('leftMonthSel').onchange = (e) => { leftViewMonth = Number(e.target.value); renderCalendars(); };
      document.getElementById('leftYearSel').onchange = (e) => { leftViewYear = Number(e.target.value); renderCalendars(); };
      document.getElementById('rightMonthSel').onchange = (e) => { rightViewMonth = Number(e.target.value); renderCalendars(); };
      document.getElementById('rightYearSel').onchange = (e) => { rightViewYear = Number(e.target.value); renderCalendars(); };

      document.getElementById('leftPrevBtn').onclick = () => shiftMonth('left', -1);
      document.getElementById('leftNextBtn').onclick = () => shiftMonth('left', 1);
      document.getElementById('rightPrevBtn').onclick = () => shiftMonth('right', -1);
      document.getElementById('rightNextBtn').onclick = () => shiftMonth('right', 1);

      document.querySelectorAll('[data-preset-yr]').forEach((btn) => {
        btn.onclick = () => {
          const val = btn.dataset.presetYr;
          if (val === 'ALL') {
            tempStartIso = '2009-12-25';
            tempEndIso = TODAY_ISO;
            leftViewYear = 2020; leftViewMonth = 0;
            rightViewYear = 2026; rightViewMonth = 11;
          } else {
            const y = Number(val);
            tempStartIso = `${y}-01-01`;
            tempEndIso = y === 2026 ? TODAY_ISO : `${y}-12-31`;
            leftViewYear = y; leftViewMonth = 0;
            rightViewYear = y; rightViewMonth = 11;
          }
          pickStep = 0;
          renderCalendars();
        };
      });
    }

    function shiftMonth(side, delta) {
      if (side === 'left') {
        let m = leftViewMonth + delta;
        let y = leftViewYear;
        if (m < 0) { m = 11; y--; }
        if (m > 11) { m = 0; y++; }
        if (y >= 2010 && y <= 2026) { leftViewMonth = m; leftViewYear = y; }
      } else {
        let m = rightViewMonth + delta;
        let y = rightViewYear;
        if (m < 0) { m = 11; y--; }
        if (m > 11) { m = 0; y++; }
        if (y >= 2010 && y <= 2026) { rightViewMonth = m; rightViewYear = y; }
      }
      renderCalendars();
    }

    function buildSingleMonthGrid(gridId, year, month) {
      const grid = document.getElementById(gridId);
      const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const prevMonthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();

      let html = '';
      for (let i = firstDow - 1; i >= 0; i--) {
        html += `<div class="cal-day muted">${prevMonthDays - i}</div>`;
      }

      for (let d = 1; d <= daysInMonth; d++) {
        const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isDisabled = iso > TODAY_ISO;
        let cls = 'cal-day';
        if (isDisabled) {
          cls += ' disabled';
        } else {
          if (iso === tempStartIso) cls += ' range-start';
          if (iso === tempEndIso) cls += ' range-end';
          if (iso > tempStartIso && iso < tempEndIso) cls += ' in-range';
        }
        html += `<div class="${cls}" data-iso="${iso}">${d}</div>`;
      }

      const totalCells = firstDow + daysInMonth;
      const trailing = (7 - (totalCells % 7)) % 7;
      for (let t = 1; t <= trailing; t++) {
        html += `<div class="cal-day muted">${t}</div>`;
      }

      grid.innerHTML = html;
      grid.querySelectorAll('[data-iso]').forEach((cell) => {
        cell.onclick = () => {
          const clicked = cell.dataset.iso;
          if (clicked > TODAY_ISO) return;
          if (pickStep === 0 || clicked < tempStartIso) {
            tempStartIso = clicked;
            tempEndIso = clicked;
            pickStep = 1;
          } else {
            tempEndIso = clicked;
            pickStep = 0;
          }
          renderCalendars();
        };
      });
    }

    function renderCalendars() {
      document.getElementById('leftMonthSel').value = String(leftViewMonth);
      document.getElementById('leftYearSel').value = String(leftViewYear);
      document.getElementById('rightMonthSel').value = String(rightViewMonth);
      document.getElementById('rightYearSel').value = String(rightViewYear);

      buildSingleMonthGrid('leftDaysGrid', leftViewYear, leftViewMonth);
      buildSingleMonthGrid('rightDaysGrid', rightViewYear, rightViewMonth);

      document.getElementById('calPreviewText').textContent =
        `${isoToDisplay(tempStartIso)} - ${isoToDisplay(tempEndIso)}`;
    }

    document.getElementById('openCalBtn').onclick = () => {
      tempStartIso = appliedStartIso;
      tempEndIso = appliedEndIso;
      const [sy, sm] = appliedStartIso.split('-').map(Number);
      const [ey, em] = appliedEndIso.split('-').map(Number);
      leftViewYear = sy; leftViewMonth = sm - 1;
      rightViewYear = ey; rightViewMonth = em - 1;
      pickStep = 0;
      renderCalendars();
      document.getElementById('calBackdrop').classList.add('open');
    };

    document.getElementById('calCancelBtn').onclick = () => {
      document.getElementById('calBackdrop').classList.remove('open');
    };

    document.getElementById('calApplyBtn').onclick = () => {
      appliedStartIso = tempStartIso;
      appliedEndIso = tempEndIso;
      updateRangeTriggerLabel();
      document.getElementById('calBackdrop').classList.remove('open');
      applySelectedDateRange(true);
      persistJournalNow(false);
    };

    // --- Persistent Closed Trades Journal (LocalStorage + Neon Auto-Sync) ---
    function persistJournalNow(triggerCloudSync = true) {
      try {
        const snapshot = {
          version: 1,
          updatedAt: Date.now(),
          appliedStartIso,
          appliedEndIso,
          balance,
          peakEquity,
          maxDrawdownPct,
          equityHistory,
          nextOrderId,
          closedTrades
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        const badge = document.getElementById('persistStatusBadge');
        if (badge) {
          badge.textContent = `💾 Tersimpan (${closedTrades.length} Trade)`;
        }
      } catch (_) {}

      if (triggerCloudSync && closedTrades.length > 0) {
        clearTimeout(cloudSyncTimer);
        cloudSyncTimer = setTimeout(() => {
          syncJournalToNeonSilent();
        }, 1500);
      }
    }

    async function syncJournalToNeonSilent() {
      try {
        const totalTrades = closedTrades.length;
        if (!totalTrades) return;
        const wins = closedTrades.filter((t) => t.pnl > 0).length;
        const winRate = (() => {
          const d = closedTrades.filter((t) => { const v = Number(t.pnl ?? t.profit ?? 0); return v > 0 || v < 0; }).length;
          return d ? Number(((wins / d) * 100).toFixed(2)) : 0;
        })();
        const netPips = Number(closedTrades.reduce((a, t) => a + t.pips, 0).toFixed(1));

        await fetch('/api/db-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `[AUTO-SAVE] Jurnal Replay ${activeInstrument} • ${totalTrades} Trades`,
            dateRange: `${appliedStartIso} s/d ${appliedEndIso}`,
            totalTrades,
            winRate,
            netPips,
            notes: `Auto-Persisted | Balance: $${balance.toFixed(2)} | Max DD: ${maxDrawdownPct.toFixed(2)}%`,
            payload: {
              autoJournal: true,
              balance,
              peakEquity,
              maxDrawdownPct,
              equityHistory: equityHistory.slice(-150),
              nextOrderId,
              closedTrades: closedTrades.slice(0, 150)
            }
          })
        });
      } catch (_) {}
    }

    async function hydratePersistentJournal() {
      let restored = false;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const data = JSON.parse(raw);
          if (data && Array.isArray(data.closedTrades)) {
            closedTrades = data.closedTrades;
            const __lsFbBal = Number.isFinite(data.balance) ? data.balance : INITIAL_BALANCE;
            const __lsStats = __recomputeClosedStatsSim(INITIAL_BALANCE, closedTrades, __lsFbBal);
            balance = __lsStats.balance;
            peakEquity = __lsStats.peak;
            maxDrawdownPct = __lsStats.maxDd;
            equityHistory = __lsStats.eqCurve;
            const maxId = closedTrades.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0);
            nextOrderId = Math.max(Number(data.nextOrderId) || 1, maxId + 1);
            if (data.appliedStartIso && data.appliedEndIso) {
              appliedStartIso = data.appliedStartIso;
              appliedEndIso = data.appliedEndIso;
            }
            restored = closedTrades.length > 0;
          }
        }
      } catch (_) {}

      if (!restored) {
        try {
          const res = await fetch('/api/db-journal');
          const json = await res.json();
          if (json.ok && Array.isArray(json.items)) {
            const autoItem = json.items.find((it) => it?.payload?.autoJournal && Array.isArray(it.payload.closedTrades));
            if (autoItem) {
              const p = autoItem.payload;
              closedTrades = p.closedTrades;
              const __clFbBal = Number(p.balance ?? INITIAL_BALANCE);
              const __clStats = __recomputeClosedStatsSim(INITIAL_BALANCE, closedTrades, __clFbBal);
              balance = __clStats.balance;
              peakEquity = __clStats.peak;
              maxDrawdownPct = __clStats.maxDd;
              equityHistory = __clStats.eqCurve;
              const maxId = closedTrades.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0);
              nextOrderId = Math.max(Number(p.nextOrderId) || 1, maxId + 1);
              persistJournalNow(false);
              restored = closedTrades.length > 0;
            }
          }
        } catch (_) {}
      }

      updateRangeTriggerLabel();
      const badge = document.getElementById('persistStatusBadge');
      if (badge) {
        badge.textContent = `💾 Tersimpan (${closedTrades.length} Trade)`;
      }
      if (restored) {
        showToast(`Memulihkan ${closedTrades.length} jurnal transaksi tersimpan!`);
      }
    }

    // --- Recursive Payload Collector & Normalization ---
    function toUnixSec(val) {
      if (val == null) return 0;
      if (typeof val === 'number') return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
      if (typeof val === 'object' && val.year && val.month && val.day) {
        return Math.floor(Date.UTC(val.year, val.month - 1, val.day) / 1000);
      }
      const s = String(val).trim();
      if (!s || /^\d{1,2}:\d{2}$/.test(s)) return 0;
      if (/^\d+$/.test(s)) {
        const n = Number(s);
        return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
      }
      const normalized = s.includes('T') ? s : s.replace(' ', 'T');
      const withTz = /([+-]\d{2}:?\d{2}|Z)$/i.test(normalized) ? normalized : `${normalized}Z`;
      const parsed = Date.parse(withTz);
      return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
    }

    function normalizeCandle(c) {
      if (Array.isArray(c) && c.length >= 5) {
        const t = toUnixSec(c[0]);
        return t ? { time: t, open: +c[1], high: +c[2], low: +c[3], close: +c[4] } : null;
      }
      if (!c || typeof c !== 'object') return null;
      const t = toUnixSec(c.time ?? c.timestamp ?? c.t ?? c.date ?? c.openTime ?? c.datetime);
      const open = Number(c.open ?? c.o);
      const high = Number(c.high ?? c.h);
      const low = Number(c.low ?? c.l);
      const close = Number(c.close ?? c.c);
      if (!t || !Number.isFinite(open) || !Number.isFinite(close)) return null;
      return { time: t, open, high, low, close };
    }

    function classifyMacroClient(title, code = '') {
      const c = String(code || '').toUpperCase();
      if (c === 'NFP') return 'NFP';
      if (c === 'CPI') return 'CPI';
      if (c === 'RATE' || c === 'FOMC' || c === 'FED') return 'SUKU BUNGA';
      const t = String(title || '').toLowerCase();
      if (/non-farm|nonfarm|\bnfp\b|employment change|payrolls/.test(t)) return 'NFP';
      if (/\bcpi\b|consumer price|inflasi/.test(t)) return 'CPI';
      if (/federal funds|fed funds|fomc|interest rate|suku bunga|fed rate|monetary policy/.test(t)) return 'SUKU BUNGA';
      return 'MAKRO';
    }

    function __recomputeClosedStatsSim(initBal, trades, fallbackBal) {
      const list = Array.isArray(trades)
        ? trades.filter((t) => t && typeof t === 'object' && !Array.isArray(t))
        : [];
      if (!list.length) {
        const fb = Number.isFinite(Number(fallbackBal)) ? Number(fallbackBal) : initBal;
        return { balance: fb, peak: Math.max(initBal, fb), maxDd: 0, eqCurve: [fb] };
      }
      const toMs = (tr) => {
        const raw = tr.closeTime ?? tr.closedAt ?? tr.exitTime ?? tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp;
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
        if (typeof raw === 'string') {
          const parsed = Date.parse(raw);
          if (Number.isFinite(parsed)) return parsed;
        }
        return null;
      };
      const ordered = list.slice();
      if (ordered.length > 1) {
        const t0 = toMs(ordered[0]);
        const tLast = toMs(ordered[ordered.length - 1]);
        if (t0 !== null && tLast !== null && t0 !== tLast) {
          ordered.sort((a, b) => {
            const ta = toMs(a);
            const tb = toMs(b);
            if (ta !== null && tb !== null && ta !== tb) return ta - tb;
            return 0;
          });
        } else {
          ordered.reverse();
        }
      }
      let run = initBal;
      let peak = initBal;
      let maxDd = 0;
      const eqCurve = [initBal];
      for (let i = 0; i < ordered.length; i++) {
        const pnl = Number(ordered[i].pnl ?? ordered[i].profit ?? 0) || 0;
        run = Number((run + pnl).toFixed(2));
        if (run > peak) peak = run;
        if (peak > 0) {
          const dd = ((peak - run) / peak) * 100;
          if (dd > maxDd) maxDd = dd;
        }
        eqCurve.push(run);
      }
      return { balance: run, peak, maxDd, eqCurve };
    }

    function __normalizeEqNumsSim(arr, initBal, fallbackBal) {
      if (!Array.isArray(arr) || !arr.length) return [fallbackBal ?? initBal];
      const out = arr.map((v) => {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (v && typeof v === 'object') {
          const n = Number(v.equity ?? v.balance ?? v.value);
          return Number.isFinite(n) ? n : NaN;
        }
        const n = Number(v);
        return Number.isFinite(n) ? n : NaN;
      }).filter(Number.isFinite);
      return out.length ? out : [fallbackBal ?? initBal];
    }

    function __wibDayKeySim(sec) {
      return new Date((sec + 7 * 3600) * 1000).toISOString().slice(0, 10);
    }

    function __eventSubKeySim(cat, title) {
      const t = String(title || '').toLowerCase();
      if (cat === 'NFP') return /\badp\b/.test(t) ? 'adp' : 'main';
      if (cat === 'CPI') {
        const isCore = /\bcore\b/.test(t);
        const isMm = /m\/m|\bmom\b/.test(t);
        const isYy = /y\/y|\byoy\b/.test(t);
        if (isCore && isMm) return 'core_mm';
        if (isCore && isYy) return 'core_yy';
        if (isCore) return 'core';
        if (isMm) return 'mm';
        if (isYy) return 'yy';
        return 'generic';
      }
      if (cat === 'SUKU BUNGA') {
        if (/statement/.test(t)) return 'statement';
        if (/minutes/.test(t)) return 'minutes';
        if (/press conference/.test(t)) return 'press';
        return 'rate';
      }
      return t.replace(/[^a-z0-9]+/g, ' ').trim();
    }

    function __dedupMacroEventsSim(items) {
      const out = [];
      const score = (e, prio) => (prio * 10) + (e.actual !== '-' ? 4 : 0) + (e.forecast !== '-' ? 2 : 0) + (e.previous !== '-' ? 1 : 0);
      for (const item of items) {
        const norm = item.ev;
        const prio = item.prio || 1;
        const day = __wibDayKeySim(norm.time);
        const sk = __eventSubKeySim(norm.category, norm.title);
        const idx = out.findIndex((it) => {
          if (it.ev.category !== norm.category || it.day !== day) return false;
          if (it.sk === sk) {
            return norm.category === 'MAKRO'
              ? Math.abs(it.ev.time - norm.time) <= 3600
              : Math.abs(it.ev.time - norm.time) <= 21600;
          }
          if (norm.category === 'CPI' && ((it.sk === 'generic' && sk === 'yy') || (it.sk === 'yy' && sk === 'generic'))) {
            return Math.abs(it.ev.time - norm.time) <= 21600;
          }
          return false;
        });
        if (idx < 0) {
          out.push({ ev: norm, prio, day, sk });
          continue;
        }
        const prev = out[idx];
        const nextScore = score(norm, prio);
        const prevScore = score(prev.ev, prev.prio);
        const win = nextScore > prevScore ? norm : prev.ev;
        const lose = nextScore > prevScore ? prev.ev : norm;
        const bestSk = (prev.sk !== 'generic' && sk === 'generic') ? prev.sk : (sk !== 'generic' ? sk : prev.sk);
        const mergedTitle = (prev.sk === 'generic' && sk === 'yy') ? norm.title
          : (sk === 'generic' && prev.sk === 'yy') ? prev.ev.title
            : (String(win.title).length >= String(lose.title).length ? win.title : lose.title);
        out[idx] = {
          ev: {
            ...win,
            title: mergedTitle,
            actual: win.actual !== '-' ? win.actual : lose.actual,
            forecast: win.forecast !== '-' ? win.forecast : lose.forecast,
            previous: win.previous !== '-' ? win.previous : lose.previous
          },
          prio: Math.max(prev.prio, prio),
          day,
          sk: bestSk
        };
      }
      return out.map((x) => x.ev).sort((a, b) => a.time - b.time);
    }

    function normalizeEventClient(ev) {
      if (!ev || typeof ev !== 'object') return null;
      const rawDate = ev.dateISO ?? ev.date;
      const rawTimeWib = String(ev.timeWIB ?? ev.timeWib ?? '').trim();
      const explicitTm = rawTimeWib.match(/(\d{1,2}):(\d{2})/);
      let t = 0;
      if (rawDate && explicitTm) {
        const d = String(rawDate).slice(0, 10);
        const hhmm = `${explicitTm[1].padStart(2, '0')}:${explicitTm[2]}`;
        const p = Date.parse(`${d}T${hhmm}:00+07:00`);
        if (Number.isFinite(p)) t = Math.floor(p / 1000);
      }
      if (!t) {
        t = toUnixSec(ev.time ?? ev.releaseTime ?? ev.eventTime ?? ev.timestamp ?? ev.datetime ?? ev.newsTime);
      }
      if (!t && rawDate) {
        const d = String(rawDate).slice(0, 10);
        const tm = String(ev.timeWIB || ev.timeWib || ev.time || '').match(/(\d{1,2}):(\d{2})/);
        const catGuess = ev.category || classifyMacroClient(ev.title ?? ev.event ?? ev.indicator ?? '', ev.code);
        const defHhmm = catGuess === 'SUKU BUNGA' ? '02:00' : '20:30';
        const hhmm = tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : defHhmm;
        const p = Date.parse(`${d}T${hhmm}:00+07:00`);
        if (Number.isFinite(p)) t = Math.floor(p / 1000);
      }
      const title = ev.title ?? ev.indicator ?? ev.event ?? ev.newsName ?? ev.news ?? ev.name;
      if (!t || !title) return null;
      const chkAct = String(ev.actualStr ?? ev.actual ?? '').trim();
      const chkFc = String(ev.forecastStr ?? ev.forecast ?? ev.consensus ?? '').trim();
      const chkPrev = String(ev.previousStr ?? ev.previous ?? '').trim();
      if ((!chkAct || chkAct === '-') && (!chkFc || chkFc === '-') && (!chkPrev || chkPrev === '-')) return null;
      const rawImp = String(ev.impact || 'HIGH').toUpperCase();
      const impact = rawImp.includes('LOW') ? 'LOW' : rawImp.includes('MED') ? 'MEDIUM' : 'HIGH';
      return {
        time: t,
        category: ev.category || classifyMacroClient(title, ev.code),
        impact,
        title: String(title).trim(),
        actual: String(ev.actualStr ?? ev.actual ?? '').trim() || '-',
        forecast: String(ev.forecastStr ?? ev.forecast ?? ev.consensus ?? '').trim() || '-',
        previous: String(ev.previousStr ?? ev.previous ?? '').trim() || '-',
        note: ev.note || '',
        country: ev.country || 'Amerika Serikat'
      };
    }

    function collectArraysFromPayload(root) {
      let bestCandles = [];
      const eventLists = [];
      const seen = new Set();

      function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 5 || seen.has(node)) return;
        seen.add(node);

        if (Array.isArray(node) && node.length > 0) {
          const sample = node[0];
          if (Array.isArray(sample) && sample.length >= 5 && normalizeCandle(sample)) {
            if (node.length > bestCandles.length) bestCandles = node;
          } else if (sample && typeof sample === 'object') {
            if (('open' in sample || 'o' in sample) && ('close' in sample || 'c' in sample)) {
              if (node.length > bestCandles.length) bestCandles = node;
            } else if (
              !('entryPrice' in sample) && !('outcome' in sample) && !('tradeStatus' in sample) && !('pipsResult' in sample) && (
                'indicator' in sample || 'event' in sample || 'title' in sample ||
                'newsName' in sample || 'actual' in sample || 'actualStr' in sample || 'newsTime' in sample
              )
            ) {
              eventLists.push(node);
            }
          }
          return;
        }

        for (const key of Object.keys(node)) {
          walk(node[key], depth + 1);
        }
      }

      walk(root, 0);
      return { rawCandles: bestCandles, rawEvents: eventLists.flat() };
    }

    function formatWib(unixSec) {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit'
      }).format(new Date(unixSec * 1000)) + ' WIB';
    }

    function formatShortDateWib(unixSec) {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      }).format(new Date(unixSec * 1000));
    }

    function getMarketSessionWib(unixSec) {
      const h = Number(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false
      }).format(new Date(unixSec * 1000)));
      if (h >= 19 && h <= 23) return '🔥 LONDON–NY OVERLAP';
      if (h >= 14 && h < 19) return '🇬🇧 SESI LONDON';
      if (h >= 0 && h < 4) return '🇺🇸 SESI NEW YORK';
      return '🌏 SESI ASIA';
    }

    function clearPriceLines(pos) {
      try {
        if (pos.entryLine) candleSeries.removePriceLine(pos.entryLine);
        if (pos.tpLine) candleSeries.removePriceLine(pos.tpLine);
        if (pos.slLine) candleSeries.removePriceLine(pos.slLine);
      } catch (_) {}
    }

    function attachPriceLines(pos) {
      pos.entryLine = candleSeries.createPriceLine({
        price: pos.entryPrice, color: '#38bdf8', lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Solid, axisLabelVisible: true,
        title: `${pos.side} ${pos.lot}`
      });
      pos.tpLine = candleSeries.createPriceLine({
        price: pos.tpPrice, color: '#10b981', lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: 'TP'
      });
      const isBeLine = Boolean(pos.beTriggered);
      pos.slLine = candleSeries.createPriceLine({
        price: pos.slPrice, color: isBeLine ? '#f59e0b' : '#ef4444', lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: isBeLine ? 'BE' : 'SL'
      });
    }

    function pushStateSnapshot() {
      stateHistoryStack.push({
        index: currentIndex,
        balance,
        peakEquity,
        maxDrawdownPct,
        equityHistory: [...equityHistory],
        nextOrderId,
        openPositions: openPositions.map((p) => {
          const { entryLine, tpLine, slLine, ...rest } = p;
          return { ...rest };
        }),
        closedTrades: closedTrades.map((t) => ({ ...t }))
      });
      if (stateHistoryStack.length > 400) stateHistoryStack.shift();
    }

    function restoreStateSnapshot(snap) {
      openPositions.forEach(clearPriceLines);
      currentIndex = snap.index;
      balance = snap.balance;
      peakEquity = snap.peakEquity;
      maxDrawdownPct = snap.maxDrawdownPct;
      equityHistory = [...snap.equityHistory];
      nextOrderId = snap.nextOrderId;
      closedTrades = snap.closedTrades.map((t) => ({ ...t }));
      openPositions = snap.openPositions.map((p) => {
        const cloned = { ...p };
        attachPriceLines(cloned);
        return cloned;
      });
      persistJournalNow(false);
    }

    function resetOpenPositionsOnly() {
      stopPlayback();
      stopLiveMode();
      openPositions.forEach(clearPriceLines);
      openPositions = [];
      stateHistoryStack = [];
      if (closedTrades.length === 0) {
        peakEquity = Math.max(INITIAL_BALANCE, balance);
        maxDrawdownPct = 0;
        equityHistory = [balance];
      } else if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
        window.__SYNC_ISOLATED_ANALYTICS__(INITIAL_BALANCE, closedTrades);
      }
      if (allCandles.length) {
        currentIndex = rangeStartCursor;
      }
      renderReplayState(true);
      showToast('Posisi aktif direset (Jurnal tertutup tetap aman).');
    }

    let activeRangeKey = '';
    let prevAppliedStartIso = '';
    let prevAppliedEndIso = '';

    function applySelectedDateRange(jumpToStart = true) {
      stopPlayback();
      stopLiveMode();

      const startSec = Math.floor(Date.parse(`${appliedStartIso}T00:00:00+07:00`) / 1000);
      const endSec = Math.floor(Date.parse(`${appliedEndIso}T23:59:59+07:00`) / 1000);
      const newRangeKey = `${appliedStartIso}|${appliedEndIso}`;

      if (!isPairRangeCovered(activeInstrument, startSec, endSec)) {
        allCandles = [];
        currentIndex = 0;
        try { candleSeries.setData([]); } catch (_) {}
        allEvents = rawArchiveEvents.filter((e) => e.time >= startSec && e.time <= endSec);
        populateMacroEventsUI();
        if (!__isFetchingPairData) {
          fetchPairCandles(activeInstrument, appliedStartIso, appliedEndIso, jumpToStart);
        }
        return;
      }

      if (!rawArchiveCandles.length) {
        allEvents = rawArchiveEvents.filter((e) => e.time >= startSec && e.time <= endSec);
        populateMacroEventsUI();
        return;
      }

      let firstIdxInArchive = rawArchiveCandles.findIndex((c) => c.time >= startSec && c.time <= endSec);
      if (firstIdxInArchive < 0) {
        if (prevAppliedStartIso && prevAppliedEndIso) {
          appliedStartIso = prevAppliedStartIso;
          appliedEndIso = prevAppliedEndIso;
        }
        showToast('Tidak ada data candle pada rentang tanggal tersebut (pasar libur/akhir pekan).', true);
        return;
      }

      const isRangeChange = Boolean(activeRangeKey && activeRangeKey !== newRangeKey);
      let closedOnSwitchMsg = '';
      if (isRangeChange && !window.__BYPASS_RANGE_CONFIRM__) {
        if (openPositions.length > 0 || closedTrades.length > 0) {
          const msgParts = [];
          if (openPositions.length > 0) msgParts.push(`${openPositions.length} posisi aktif akan ditutup`);
          if (closedTrades.length > 0) msgParts.push(`${closedTrades.length} transaksi jurnal akan direset ke saldo awal`);
          const ok = window.confirm(
            `Pindah rentang tanggal ke ${appliedStartIso} s/d ${appliedEndIso}?\n\n` +
            `• ${msgParts.join('\n• ')}\n\n` +
            `Supaya hasil periode lama & baru tidak bercampur. (Gunakan "+ Buat backtest" jika ingin menyimpan periode ini.)`
          );
          if (!ok) {
            appliedStartIso = prevAppliedStartIso;
            appliedEndIso = prevAppliedEndIso;
            showToast('Pergantian rentang tanggal dibatalkan.');
            return;
          }
          if (openPositions.length > 0) {
            const closePx = Number(allCandles[currentIndex]?.close) || 0;
            let switchPnl = 0;
            const nPos = openPositions.length;
            if (closePx > 0) {
              for (const pos of openPositions) {
                const __sCfg = getInstCfg(pos.instrument || activeInstrument);
                const diff = pos.side === 'BUY' ? (closePx - pos.entryPrice) : (pos.entryPrice - closePx);
                const pips = Number((diff / __sCfg.pipSize).toFixed(1));
                switchPnl += Number((pips * __sCfg.pipValuePerLot * pos.lot).toFixed(2));
                clearPriceLines(pos);
              }
            } else {
              openPositions.forEach(clearPriceLines);
            }
            closedOnSwitchMsg = ` (${nPos} posisi ditutup: ${switchPnl >= 0 ? '+$' : '-$'}${Math.abs(switchPnl).toFixed(2)})`;
          }
          openPositions = [];
          closedTrades = [];
          balance = INITIAL_BALANCE;
          peakEquity = INITIAL_BALANCE;
          maxDrawdownPct = 0;
          equityHistory = [INITIAL_BALANCE];
          stateHistoryStack = [];
          persistJournalNow(false);
        } else {
          peakEquity = Math.max(INITIAL_BALANCE, balance);
          maxDrawdownPct = 0;
          equityHistory = [balance];
          stateHistoryStack = [];
        }
      }

      // Lewati stub candle libur 0-range (open === high === low === close) jika candle berikutnya masih di rentang sama
      while (
        firstIdxInArchive + 1 < rawArchiveCandles.length &&
        rawArchiveCandles[firstIdxInArchive + 1].time <= endSec &&
        rawArchiveCandles[firstIdxInArchive].high === rawArchiveCandles[firstIdxInArchive].low
      ) {
        firstIdxInArchive++;
      }

      // Sertakan 80 candle konteks historis sebelumnya agar chart langsung terisi penuh seperti TradingView Bar Replay
      const contextStartIdx = Math.max(0, firstIdxInArchive - 80);
      const sliced = [];
      let targetCursor = 0;
      for (let i = contextStartIdx; i < rawArchiveCandles.length; i++) {
        const c = rawArchiveCandles[i];
        if (c.time > endSec) break;
        if (i === firstIdxInArchive) targetCursor = sliced.length;
        sliced.push(c);
      }

      allEvents = rawArchiveEvents.filter((e) => e.time >= startSec && e.time <= endSec);
      populateMacroEventsUI();

      allCandles = sliced;
      rangeStartCursor = targetCursor;

      // Jika rentang sama atau pemuatan awal sesi, pertahankan posisi aktif & sesuaikan entryIndex
      if ((!isRangeChange || window.__BYPASS_RANGE_CONFIRM__) && openPositions.length > 0) {
        for (const pos of openPositions) {
          const reIdx = findCandleIndexForEvent(sliced, pos.entryTime);
          if (reIdx >= 0) pos.entryIndex = reIdx;
        }
        currentIndex = jumpToStart
          ? Math.max(targetCursor, Math.min(currentIndex, sliced.length - 1))
          : Math.min(currentIndex, sliced.length - 1);
      } else {
        if (openPositions.length > 0) {
          openPositions.forEach(clearPriceLines);
          openPositions = [];
        }
        stateHistoryStack = [];
        if (jumpToStart) {
          currentIndex = targetCursor;
        } else {
          currentIndex = Math.min(Math.max(0, currentIndex), sliced.length - 1);
        }
      }

      activeRangeKey = newRangeKey;
      prevAppliedStartIso = appliedStartIso;
      prevAppliedEndIso = appliedEndIso;

      renderReplayState(true);
      if (closedOnSwitchMsg) {
        showToast(`Rentang baru aktif${closedOnSwitchMsg}. Jurnal direset bersih.`);
      }
      setTimeout(() => {
        const visibleBars = Math.min(85, currentIndex + 1);
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, currentIndex - visibleBars + 5),
          to: currentIndex + 6
        });
      }, 60);
    }

    function populateMacroEventsUI() {
      const sel = document.getElementById('eventJumpSelect');
      const pillsBox = document.getElementById('macroPillsContainer');
      const countLbl = document.getElementById('macroCountLabel');

      const filteredList = allEvents
        .map((ev, origIdx) => ({ ev, origIdx }))
        .filter(({ ev }) => activeNewsCatFilter === 'ALL' || ev.category === activeNewsCatFilter);

      countLbl.textContent = `📰 RILIS BERITA MAKRO TERVERIFIKASI (${filteredList.length} / ${allEvents.length} EVENT):`;

      if (!filteredList.length) {
        sel.innerHTML = '<option value="">Tidak ada jadwal NFP/CPI/Suku Bunga pada rentang ini</option>';
        pillsBox.innerHTML = '<div style="width:100%;font-size:11px;color:var(--muted);white-space:normal;line-height:1.4;">Pilih rentang tahun/bulan lain untuk melihat rilis NFP, CPI, &amp; Suku Bunga.</div>';
        return;
      }

      sel.innerHTML = filteredList.map(({ ev, origIdx }) => (
        `<option value="${origIdx}">[${ev.category}] ${formatWib(ev.time)} • ${ev.title} (Act: ${ev.actual} / Fc: ${ev.forecast})</option>`
      )).join('');

      pillsBox.innerHTML = filteredList.map(({ ev, origIdx }) => `
        <button type="button" class="macro-pill" data-ev-idx="${origIdx}">
          <div><span class="macro-cat">${ev.category}</span><strong>${ev.title}</strong></div>
          <div style="color:var(--muted);font-size:10px;margin-top:2px;">
            ${formatShortDateWib(ev.time)} WIB • ${ev.actual === '-' && ev.forecast === '-' ? '<span style="color:#94a3b8;">FOMC Statement (Tanpa angka)</span>' : `Act: <strong style="color:#f8fafc;">${ev.actual}</strong> | Fc: ${ev.forecast}`}
          </div>
        </button>
      `).join('');

      pillsBox.querySelectorAll('[data-ev-idx]').forEach((btn) => {
        btn.onclick = () => {
          const idx = Number(btn.dataset.evIdx);
          const ev = allEvents[idx];
          jumpToEventIndex(idx);
          if (ev) openTvNewsCard([ev], null);
        };
      });
    }

    document.querySelectorAll('[data-news-cat]').forEach((chip) => {
      chip.onclick = () => {
        document.querySelectorAll('[data-news-cat]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        activeNewsCatFilter = chip.dataset.newsCat;
        populateMacroEventsUI();
      };
    });

    async function loadMarketData() {
      await hydratePersistentJournal();

      const clockEl = document.getElementById('simClock');
      clockEl.textContent = 'Mengunduh data asli Dukascopy & Arsip Berita...';

      try {
        const bootPair = activeInstrument;
        const candleUrl = bootPair === 'EURUSD'
          ? `/api/replay-candles?instrument=EURUSD&timeframe=H4&startDate=${encodeURIComponent(appliedStartIso)}&endDate=${encodeURIComponent(appliedEndIso)}`
          : '/api/xau-strategy?startYear=2010&endYear=2026';

        const [stratRes, newsRes, histRes] = await Promise.allSettled([
          fetch(candleUrl),
          fetch('/api/replay-news'),
          fetch('/api/history')
        ]);

        const stratJson = stratRes.status === 'fulfilled' && stratRes.value.ok ? await stratRes.value.json() : {};
        const newsJson = newsRes.status === 'fulfilled' && newsRes.value.ok ? await newsRes.value.json() : {};
        const histJson = histRes.status === 'fulfilled' && histRes.value.ok ? await histRes.value.json() : {};

        const rawCandles = Array.isArray(stratJson.candles)
          ? stratJson.candles
          : collectArraysFromPayload(stratJson).rawCandles;
        const { rawEvents: histEvents } = collectArraysFromPayload(histJson);

        const cMap = pairCandleMaps[bootPair];
        cMap.clear();
        for (const item of rawCandles) {
          const norm = normalizeCandle(item);
          if (norm) cMap.set(norm.time, norm);
        }
        if (bootPair === 'XAUUSD' && cMap.size > 0) {
          __xauArchiveLoaded = true;
        } else if (bootPair === 'EURUSD' && stratJson.ok && rawCandles.length > 0) {
          const __bs = Math.floor(Date.parse(`${appliedStartIso}T00:00:00+07:00`) / 1000);
          const __be = Math.min(Math.floor(Date.now() / 1000), Math.floor(Date.parse(`${appliedEndIso}T23:59:59+07:00`) / 1000));
          recordPairRange('EURUSD', __bs, __be);
        }
        if (activeInstrument === bootPair) {
          rawArchiveCandles = Array.from(cMap.values()).sort((a, b) => a.time - b.time);
        }

        const taggedEvents = [];
        for (const rawEv of [...histEvents, ...(Array.isArray(histJson) ? histJson : [])]) {
          const norm = normalizeEventClient(rawEv);
          if (norm) taggedEvents.push({ ev: norm, prio: 1 });
        }
        // Prioritas tertinggi: arsip terverifikasi dari /api/replay-news
        for (const rawEv of (Array.isArray(newsJson.events) ? newsJson.events : [])) {
          const norm = normalizeEventClient(rawEv);
          if (norm) taggedEvents.push({ ev: norm, prio: 2 });
        }
        rawArchiveEvents = __dedupMacroEventsSim(taggedEvents);

        applySelectedDateRange(true);

        if (!rawArchiveCandles.length) {
          clockEl.textContent = 'Data OHLC kosong';
          return;
        }

        showToast(`Siap! ${allCandles.length} candle H4 & ${allEvents.length} berita makro dimuat.`);
      } catch (err) {
        clockEl.textContent = 'Gagal memuat data: ' + err.message;
        showToast('Gagal memuat data pasar: ' + err.message, true);
      }
    }

    function findCandleIndexForEvent(candles, evTime) {
      if (!candles || !candles.length) return -1;
      let lo = 0;
      let hi = candles.length - 1;
      let ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (candles[mid].time <= evTime) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (ans < 0) return 0;
      if (evTime - candles[ans].time >= 14400 && ans + 1 < candles.length) {
        return ans + 1;
      }
      return ans;
    }

    function jumpToEventIndex(idx) {
      const ev = allEvents[idx];
      if (!ev || !allCandles.length) {
        showToast('Tidak ada jadwal berita berikutnya pada rentang ini.', true);
        return;
      }
      stopPlayback();
      stopLiveMode();
      let foundBar = findCandleIndexForEvent(allCandles, ev.time);
      if (foundBar < 0) foundBar = allCandles.length - 1;

      if (openPositions.length > 0 && foundBar < currentIndex) {
        showToast('Tutup posisi aktif dulu sebelum melompat mundur ke berita sebelumnya.', true);
        return;
      }
      if (openPositions.length > 0 && foundBar > currentIndex) {
        for (let k = currentIndex + 1; k <= foundBar; k++) {
          currentIndex = k;
          evaluateOpenPositionsOnCandle(allCandles[k]);
        }
      } else {
        currentIndex = foundBar;
      }

      stateHistoryStack = [];
      document.getElementById('eventJumpSelect').value = String(idx);
      renderReplayState(true);
      const visibleBars = Math.min(85, currentIndex + 1);
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, currentIndex - visibleBars + 10),
        to: currentIndex + 10
      });
      showToast(`Rilis H4: [${ev.category}] ${ev.title} (${formatWib(ev.time)})`);
    }

    function jumpToNextNewsEvent() {
      if (!allEvents.length || !allCandles.length) return;
      const curTime = allCandles[currentIndex]?.time || 0;
      const nextIdx = allEvents.findIndex((e) => e.time >= curTime + 14400);
      if (nextIdx < 0) {
        showToast('Sudah berada di berita terakhir pada rentang ini.', true);
        return;
      }
      jumpToEventIndex(nextIdx);
    }

    async function runLiveCycle(mySeq) {
      if (!isLiveMode || mySeq !== liveSeq) return;
      const nowSec = Math.floor(Date.now() / 1000);
      document.getElementById('simClock').textContent = `${formatWib(nowSec)} (LIVE)`;

      try {
        const reqPair = activeInstrument;
        const res = await fetch(`/api/live-xau?pair=${encodeURIComponent(reqPair)}`);
        const json = await res.json();
        if (!isLiveMode || mySeq !== liveSeq || reqPair !== activeInstrument) return;

        if (json.ok && json.price) {
          const livePrice = Number(json.price);
          latestQuote = {
            bid: Number(json.bid || livePrice),
            ask: Number(json.ask || livePrice),
            mid: livePrice,
            source: json.source || getInstCfg(reqPair).liveSource
          };

          const h4Bucket = Math.floor(nowSec / 14400) * 14400;
          let last = allCandles[allCandles.length - 1];
          const isNewBar = !last || last.time < h4Bucket;

          if (isNewBar) {
            const openPrice = last ? last.close : livePrice;
            last = {
              time: h4Bucket,
              open: openPrice,
              high: Math.max(openPrice, livePrice),
              low: Math.min(openPrice, livePrice),
              close: livePrice
            };
            allCandles.push(last);
            currentIndex = allCandles.length - 1;
            candleSeries.setData(allCandles);
          } else {
            last.high = Math.max(last.high, livePrice);
            last.low = Math.min(last.low, livePrice);
            last.close = livePrice;
            currentIndex = allCandles.length - 1;
            candleSeries.update(last);
          }

          evaluateOpenPositionsOnCandle(last);
          updateHudAndPositions(last);
          document.getElementById('simClock').textContent = `${formatWib(nowSec)} (LIVE)`;
          document.getElementById('simPrice').textContent = `${activeInstrument}: ${fmtPx(livePrice)} (B:${fmtPx(latestQuote.bid)} / A:${fmtPx(latestQuote.ask)})`;
          document.getElementById('dataSourceBadge').textContent = `🔴 ${latestQuote.source.toUpperCase()}`;
        }
      } catch (_) {}

      if (isLiveMode && mySeq === liveSeq) {
        liveLoopTimer = setTimeout(() => runLiveCycle(mySeq), 3500);
      }
    }

    function toggleLiveMode() {
      if (isLiveMode) {
        stopLiveMode();
        renderReplayState(true);
        return;
      }
      stopPlayback();
      isLiveMode = true;
      liveSeq++;
      const btn = document.getElementById('liveModeBtn');
      btn.classList.add('active');
      btn.textContent = '⏹️ Stop';
      document.getElementById('modeLabel').textContent = 'LIVE:';
      allCandles = [...rawArchiveCandles];
      currentIndex = Math.max(0, allCandles.length - 1);
      renderReplayState(true);
      chart.timeScale().scrollToRealTime();
      runLiveCycle(liveSeq);
      showToast(`Live Real-Time ${getInstCfg().label} aktif`);
    }

    function stopLiveMode() {
      isLiveMode = false;
      liveSeq++;
      if (liveLoopTimer) {
        clearTimeout(liveLoopTimer);
        liveLoopTimer = null;
      }
      latestQuote = { bid: null, ask: null, mid: null, source: 'DUKASCOPY H4' };
      const btn = document.getElementById('liveModeBtn');
      btn.classList.remove('active');
      btn.textContent = '🔴 Live';
      document.getElementById('modeLabel').textContent = 'WAKTU:';
      document.getElementById('dataSourceBadge').textContent = 'DUKASCOPY H4';
    }

    function evaluateOpenPositionsOnCandle(candle) {
      const stillOpen = [];
      let anyClosed = false;
      let beMovedCount = 0;
      const autoBeOn = Boolean(document.getElementById('simAutoBeToggle')?.checked);

      for (const pos of openPositions) {
        const isBuy = pos.side === 'BUY';
        const origSl = Number.isFinite(pos.origSlPrice) ? pos.origSlPrice : pos.slPrice;
        const rDist = (Number.isFinite(pos.rDist) && pos.rDist > 0)
          ? pos.rDist
          : Math.abs(pos.entryPrice - origSl);
        const __evCfg = getInstCfg(pos.instrument || activeInstrument);
        const hasValidR = rDist > __evCfg.pipSize;
        const oneRPrice = Number.isFinite(pos.beTriggerPrice)
          ? pos.beTriggerPrice
          : roundPx(isBuy ? pos.entryPrice + rDist : pos.entryPrice - rDist, __evCfg.code);
        const twoRPrice = Number.isFinite(pos.twoRPrice)
          ? pos.twoRPrice
          : roundPx(isBuy ? pos.entryPrice + rDist * 2 : pos.entryPrice - rDist * 2, __evCfg.code);
        const __minThr = __evCfg.code === 'EURUSD' ? __evCfg.pipSize * 2 : __evCfg.pipSize * 10;
        const moveThr = hasValidR ? Math.max(__minThr, rDist * 0.15) : __minThr;

        if (typeof pos.barsSeen !== 'number') pos.barsSeen = 0;
        pos.barsSeen += 1;

        const wasBe = Boolean(pos.beTriggered);
        const prevHit1R = Boolean(pos.hit1R);
        const prevMovedFav = Boolean(pos.movedFav);
        const prevMovedAdv = Boolean(pos.movedAdv);
        const isTracked = pos.pathTracked === true && hasValidR;

        const favPrice = isBuy ? candle.high : candle.low;
        const advPrice = isBuy ? candle.low : candle.high;
        const favDist = isBuy ? (favPrice - pos.entryPrice) : (pos.entryPrice - favPrice);
        const advDist = isBuy ? (pos.entryPrice - advPrice) : (advPrice - pos.entryPrice);
        const touchEntryFromFav = isBuy ? (candle.low <= pos.entryPrice) : (candle.high >= pos.entryPrice);
        const touchEntryFromAdv = isBuy ? (candle.high >= pos.entryPrice) : (candle.low <= pos.entryPrice);
        const closeAtOrPastEntryAdv = isBuy ? (candle.close <= pos.entryPrice) : (candle.close >= pos.entryPrice);
        const closeAtOrPastEntryFav = isBuy ? (candle.close >= pos.entryPrice) : (candle.close <= pos.entryPrice);

        const hitSl = isBuy ? candle.low <= pos.slPrice : candle.high >= pos.slPrice;
        const hitTp = isBuy ? candle.high >= pos.tpPrice : candle.low <= pos.tpPrice;
        const barHit1R = hasValidR && (isBuy ? candle.high >= oneRPrice : candle.low <= oneRPrice);
        const barHit2R = hasValidR && (isBuy ? candle.high >= twoRPrice : candle.low <= twoRPrice);

        if (isTracked) {
          if (prevMovedFav && touchEntryFromFav) pos.returnedToEntryAfterFav = true;
          if (prevMovedAdv && touchEntryFromAdv) pos.returnedToEntryAfterAdv = true;
          if (prevHit1R && touchEntryFromFav && !(pos.hit2RLocked && pos.hit2RNoRetest)) pos.retestEntryAfter1R = true;
          if (pos.barsSeen > 1 && favDist >= moveThr && touchEntryFromFav && closeAtOrPastEntryAdv) {
            pos.returnedToEntryAfterFav = true;
          }
          if (pos.barsSeen > 1 && advDist >= moveThr && touchEntryFromAdv && closeAtOrPastEntryFav) {
            pos.returnedToEntryAfterAdv = true;
          }
          if (favDist >= moveThr) pos.movedFav = true;
          if (advDist >= moveThr) pos.movedAdv = true;
        }

        let hitPrice = null;
        let reason = '';

        if (wasBe) {
          if (hitSl && hitTp) {
            const distSl = Math.abs(candle.open - pos.slPrice);
            const distTp = Math.abs(candle.open - pos.tpPrice);
            if (distSl <= distTp) { hitPrice = pos.slPrice; reason = 'BE HIT'; }
            else { hitPrice = pos.tpPrice; reason = 'TP HIT'; }
          } else if (hitSl) { hitPrice = pos.slPrice; reason = 'BE HIT'; }
          else if (hitTp) { hitPrice = pos.tpPrice; reason = 'TP HIT'; }

          if (reason === 'BE HIT' && isTracked && prevHit1R && !(pos.hit2RLocked && pos.hit2RNoRetest)) {
            pos.retestEntryAfter1R = true;
          }
          if (reason === 'TP HIT' && isTracked && barHit2R && !pos.hit2RLocked) {
            pos.hit2R = true;
            pos.hit2RLocked = true;
            pos.hit2RNoRetest = !pos.returnedToEntryAfterFav;
          }
        } else if (hitSl && hitTp) {
          const distSl = Math.abs(candle.open - pos.slPrice);
          const distTp = Math.abs(candle.open - pos.tpPrice);
          if (distSl <= distTp) {
            hitPrice = pos.slPrice;
            reason = 'SL HIT';
          } else {
            hitPrice = pos.tpPrice;
            reason = 'TP HIT';
            if (isTracked) {
              if (barHit1R) pos.hit1R = true;
              if (barHit2R && !pos.hit2RLocked) {
                pos.hit2R = true;
                pos.hit2RLocked = true;
                pos.hit2RNoRetest = !pos.returnedToEntryAfterFav;
              }
            }
          }
        } else if (hitSl) {
          if (barHit1R) {
            const distSl = Math.abs(candle.open - pos.slPrice);
            const distBe = Math.abs(candle.open - oneRPrice);
            if (distBe < distSl) {
              if (isTracked) {
                pos.hit1R = true;
                pos.retestEntryAfter1R = true;
                pos.returnedToEntryAfterFav = true;
              }
              if (autoBeOn) {
                pos.beTriggered = true;
                pos.slPrice = pos.entryPrice;
                pos.beTime = candle.time;
                hitPrice = pos.entryPrice;
                reason = 'BE HIT';
              } else {
                hitPrice = pos.slPrice;
                reason = 'SL HIT';
              }
            } else {
              hitPrice = pos.slPrice;
              reason = 'SL HIT';
            }
          } else {
            hitPrice = pos.slPrice;
            reason = 'SL HIT';
          }
        } else if (hitTp) {
          if (isTracked) {
            if (barHit1R) pos.hit1R = true;
            if (barHit2R && !pos.hit2RLocked) {
              pos.hit2R = true;
              pos.hit2RLocked = true;
              pos.hit2RNoRetest = !pos.returnedToEntryAfterFav;
            }
          }
          hitPrice = pos.tpPrice;
          reason = 'TP HIT';
        } else if (barHit1R) {
          if (isTracked) pos.hit1R = true;
          if (isTracked && barHit2R && !pos.hit2RLocked) {
            pos.hit2R = true;
            pos.hit2RLocked = true;
            pos.hit2RNoRetest = !pos.returnedToEntryAfterFav;
          }
          if (touchEntryFromFav && closeAtOrPastEntryAdv) {
            if (isTracked) {
              pos.retestEntryAfter1R = true;
              pos.returnedToEntryAfterFav = true;
            }
            if (autoBeOn) {
              pos.beTriggered = true;
              pos.slPrice = pos.entryPrice;
              pos.beTime = candle.time;
              hitPrice = pos.entryPrice;
              reason = 'BE HIT';
            }
          } else if (autoBeOn) {
            pos.beTriggered = true;
            pos.slPrice = pos.entryPrice;
            pos.beTime = candle.time;
            clearPriceLines(pos);
            attachPriceLines(pos);
            beMovedCount++;
          }
        } else if (isTracked && barHit2R && !pos.hit2RLocked) {
          pos.hit2R = true;
          pos.hit2RLocked = true;
          pos.hit2RNoRetest = !pos.returnedToEntryAfterFav;
        }

        if (hitPrice !== null) {
          closePosition(pos, hitPrice, candle.time, reason, false, false);
          anyClosed = true;
        } else {
          stillOpen.push(pos);
        }
      }
      openPositions = stillOpen;
      if (beMovedCount > 0) {
        showToast(`🛡️ Auto-BE aktif: ${beMovedCount} posisi SL dipindah ke titik entry.`);
      }
      if (anyClosed) persistJournalNow(true);
    }

    function closePosition(pos, exitPrice, exitTime, reason, removeFromArray = true, saveNow = true) {
      clearPriceLines(pos);
      const __posCfg = getInstCfg(pos.instrument || activeInstrument);
      const diff = pos.side === 'BUY' ? (exitPrice - pos.entryPrice) : (pos.entryPrice - exitPrice);
      const pips = Number((diff / __posCfg.pipSize).toFixed(1));
      const pnl = Number((pips * __posCfg.pipValuePerLot * pos.lot).toFixed(2));
      balance = Number((balance + pnl).toFixed(2));
      equityHistory.push(balance);

      const __origSl = Number.isFinite(pos.origSlPrice) ? pos.origSlPrice : pos.slPrice;
      const __rDist = (Number.isFinite(pos.rDist) && pos.rDist > 0)
        ? pos.rDist
        : Math.abs(pos.entryPrice - __origSl);
      const __pathTracked = pos.pathTracked === true && __rDist > __posCfg.pipSize;
      const __hit2RNoRetest = __pathTracked && Boolean(pos.hit2R) && (
        pos.hit2RLocked ? Boolean(pos.hit2RNoRetest) : !pos.returnedToEntryAfterFav
      );
      const __retestEntryAfter1R = __pathTracked && !__hit2RNoRetest && Boolean(pos.retestEntryAfter1R);
      const __pureDirectLoss = __pathTracked && !__hit2RNoRetest && !__retestEntryAfter1R &&
        pnl < 0 && reason === 'SL HIT' && !pos.hit1R;

      closedTrades.unshift({
        id: pos.id,
        instrument: __posCfg.code,
        pipSize: __posCfg.pipSize,
        decimals: __posCfg.decimals,
        side: pos.side,
        lot: pos.lot,
        entryTime: pos.entryTime,
        exitTime,
        entryPrice: pos.entryPrice,
        exitPrice,
        origSlPrice: __origSl,
        beTriggered: Boolean(pos.beTriggered),
        beTime: pos.beTime || null,
        reason,
        pips,
        pnl,
        barsHeld: Math.max(1, currentIndex - pos.entryIndex),
        rangeKey: activeRangeKey || `${appliedStartIso}|${appliedEndIso}`,
        pathTracked: __pathTracked,
        hit1R: Boolean(pos.hit1R),
        hit2R: Boolean(pos.hit2R),
        hit2RNoRetest: __hit2RNoRetest,
        retestEntryAfter1R: __retestEntryAfter1R,
        pureDirectLoss: __pureDirectLoss
      });

      if (removeFromArray) {
        openPositions = openPositions.filter((p) => p.id !== pos.id);
      }
      if (saveNow) {
        persistJournalNow(true);
        if (typeof window.__REFRESH_MYFXBOOK_ANALYTICS__ === 'function' && !window.__IN_MFX__) {
          window.__IN_MFX__ = true;
          try { window.__REFRESH_MYFXBOOK_ANALYTICS__(INITIAL_BALANCE, closedTrades); } finally { window.__IN_MFX__ = false; }
        }
        if (typeof window.__REFRESH_THREE_NEWS__ === 'function') {
          try { window.__REFRESH_THREE_NEWS__(); } catch (_) {}
        }
      }
    }

    function openMarketOrder(side) {
      const candle = allCandles[currentIndex];
      if (!candle) return;
      pushStateSnapshot();

      const __ordCfg = getInstCfg(activeInstrument);
      const lot = Math.max(0.01, Number(document.getElementById('lotInput').value || 0.1));
      const slPips = Math.max(__ordCfg.slMin, Number(document.getElementById('slPipsInput').value || __ordCfg.defaultSl));
      const tpPips = Math.max(__ordCfg.slMin, Number(document.getElementById('tpPipsInput').value || __ordCfg.defaultTp));

      const entryPrice = roundPx(
        isLiveMode && latestQuote.ask && latestQuote.bid
          ? (side === 'BUY' ? latestQuote.ask : latestQuote.bid)
          : candle.close,
        __ordCfg.code
      );

      const slPrice = roundPx(
        side === 'BUY' ? (entryPrice - slPips * __ordCfg.pipSize) : (entryPrice + slPips * __ordCfg.pipSize),
        __ordCfg.code
      );
      const tpPrice = roundPx(
        side === 'BUY' ? (entryPrice + tpPips * __ordCfg.pipSize) : (entryPrice - tpPips * __ordCfg.pipSize),
        __ordCfg.code
      );

      const flipOn = Boolean(document.getElementById('simFlipCloseToggle')?.checked);
      const oppPositions = flipOn ? openPositions.filter((p) => p.side !== side) : [];
      const orderTime = isLiveMode ? Math.floor(Date.now() / 1000) : candle.time;
      if (oppPositions.length > 0) {
        for (const opp of oppPositions) {
          closePosition(opp, entryPrice, orderTime, 'OPPOSITE_CLOSE', true, false);
        }
      }

      const rDist = Math.abs(entryPrice - slPrice);
      const beTriggerPrice = roundPx(side === 'BUY' ? entryPrice + rDist : entryPrice - rDist, __ordCfg.code);
      const twoRPrice = roundPx(side === 'BUY' ? entryPrice + rDist * 2 : entryPrice - rDist * 2, __ordCfg.code);

      const pos = {
        id: nextOrderId++,
        instrument: __ordCfg.code,
        pipSize: __ordCfg.pipSize,
        decimals: __ordCfg.decimals,
        side,
        lot,
        entryPrice,
        slPrice,
        origSlPrice: slPrice,
        beTriggerPrice,
        twoRPrice,
        rDist,
        beTriggered: false,
        beTime: null,
        tpPrice,
        entryTime: orderTime,
        entryIndex: currentIndex,
        pathTracked: rDist > PIP_SIZE,
        barsSeen: 0,
        movedFav: false,
        movedAdv: false,
        hit1R: false,
        hit2R: false,
        hit2RLocked: false,
        hit2RNoRetest: false,
        returnedToEntryAfterFav: false,
        returnedToEntryAfterAdv: false,
        retestEntryAfter1R: false
      };
      attachPriceLines(pos);
      openPositions.push(pos);
      updateHudAndPositions(candle);
      if (oppPositions.length > 0) {
        persistJournalNow(true);
        showToast(`${side} ${lot} lot @ ${fmtPx(entryPrice, __ordCfg.code)} (tutup ${oppPositions.length} posisi lawan)`);
      } else {
        showToast(`${side} ${lot} lot @ ${fmtPx(entryPrice, __ordCfg.code)}`);
      }
    }

    function stepForward() {
      if (isLiveMode) stopLiveMode();
      if (currentIndex >= allCandles.length - 1) {
        stopPlayback();
        showToast('Mencapai akhir rentang tanggal.');
        return;
      }
      pushStateSnapshot();
      currentIndex++;
      const newCandle = allCandles[currentIndex];
      evaluateOpenPositionsOnCandle(newCandle);
      renderReplayState(true);
    }

    function stepBackward() {
      if (isLiveMode) stopLiveMode();
      stopPlayback();
      if (stateHistoryStack.length > 0) {
        const prev = stateHistoryStack.pop();
        restoreStateSnapshot(prev);
        renderReplayState(true);
        return;
      }
      if (openPositions.length > 0) {
        const minEntryIdx = Math.min(...openPositions.map((p) => (Number.isFinite(p.entryIndex) ? p.entryIndex : 0)));
        if (currentIndex <= minEntryIdx) {
          showToast('Tidak bisa mundur melewati candle entry posisi aktif.', true);
          return;
        }
      }
      if (currentIndex <= 1) return;
      currentIndex--;
      renderReplayState(true);
    }

    function togglePlay() {
      if (isLiveMode) stopLiveMode();
      if (playTimer) {
        stopPlayback();
      } else {
        const ms = Number(document.getElementById('speedSelect').value || 600);
        document.getElementById('playPauseBtn').textContent = '⏸️ Pause';
        playTimer = setInterval(stepForward, ms);
      }
    }

    function stopPlayback() {
      if (playTimer) {
        clearInterval(playTimer);
        playTimer = null;
      }
      document.getElementById('playPauseBtn').textContent = '▶️ Play';
    }

    function formatTvCardDate(unixSec) {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Jakarta',
        month: 'short', day: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date(unixSec * 1000));
    }

    function openTvNewsCard(eventsGroup, jumpTime = null) {
      const modal = document.getElementById('tvNewsCardModal');
      const body = document.getElementById('tvNewsCardBody');
      if (!eventsGroup || !eventsGroup.length) return;

      body.innerHTML = eventsGroup.map((ev) => `
        <div class="tv-ev-block">
          <div class="tv-ev-title">${ev.title}</div>
          <div class="tv-ev-sub">
            <span>${formatTvCardDate(ev.time)} WIB</span>
            <span class="tv-imp-badge tv-imp-${ev.impact || 'HIGH'}">${ev.impact || 'HIGH'}</span>
          </div>
          <div class="tv-kv-row"><span>Actual</span><strong class="mono">${ev.actual}</strong></div>
          <div class="tv-kv-row"><span>Consensus</span><strong class="mono">${ev.forecast}</strong></div>
          <div class="tv-kv-row"><span>Previous</span><strong class="mono">${ev.previous}</strong></div>
          <div class="tv-kv-row"><span>Country</span><strong>${ev.country || 'Amerika Serikat'} 🇺🇸</strong></div>
          ${ev.note ? `<div style="margin-top:8px;padding:6px 8px;border-radius:6px;background:rgba(148,163,184,0.1);font-size:11px;color:#94a3b8;">ℹ️ ${ev.note}</div>` : ''}
        </div>
      `).join('') + `
        <div style="margin-top:14px;display:flex;gap:8px;">
          ${jumpTime ? `<button type="button" class="btn btn-gold" style="flex:1;" id="tvCardJumpBtn">⚡ Lompat Pra-Rilis (-3 H4)</button>` : ''}
          <button type="button" class="btn" style="flex:1;" id="tvCardCloseBtn">Tutup</button>
        </div>
      `;

      modal.classList.add('open');
      document.getElementById('tvCardCloseBtn').onclick = () => modal.classList.remove('open');
      const jBtn = document.getElementById('tvCardJumpBtn');
      if (jBtn && jumpTime) {
        jBtn.onclick = () => {
          modal.classList.remove('open');
          const idx = allEvents.findIndex((e) => e.time === jumpTime);
          if (idx >= 0) jumpToEventIndex(idx);
        };
      }
    }

    document.getElementById('tvNewsCardModal').onclick = (e) => {
      if (e.target.id === 'tvNewsCardModal') e.target.classList.remove('open');
    };

    let latestNewsLabels = [];
    let __newsLabelResizeBound = false;

    function formatWibH4Range(sec) {
      const startStr = formatWib(sec);
      const endStr = formatWib(sec + 14400);
      const sm = startStr.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+WIB$/);
      const em = endStr.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+WIB$/);
      if (!sm || !em) return startStr;
      if (sm[1] === em[1]) return `${sm[1]} ${sm[2]}–${em[2]} WIB`;
      const [, eM, eD] = em[1].split('-');
      return `${sm[1]} ${sm[2]}–${eM}-${eD} ${em[2]} WIB`;
    }

    function escapeNewsLabelHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function getNewsLabelHostAndPane() {
      const flagLayer = document.getElementById('chartFlagLayer');
      const paneEl = (typeof chart.chartElement === 'function' && chart.chartElement())
        || document.getElementById('chart')
        || document.getElementById('replayChart')
        || (flagLayer && flagLayer.parentElement);
      if (!paneEl) return null;
      let host = (flagLayer && flagLayer.parentElement) || paneEl.parentElement || paneEl;
      if (!host.contains(paneEl)) host = paneEl.parentElement || paneEl;
      return { host, paneEl };
    }

    function getOrCreateNewsLabelLayer() {
      const pair = getNewsLabelHostAndPane();
      if (!pair) return null;
      const { host, paneEl } = pair;
      if (getComputedStyle(host).position === 'static') {
        host.style.position = 'relative';
      }
      let overlay = document.getElementById('chartNewsLabelLayer');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'chartNewsLabelLayer';
        overlay.style.cssText = 'position:absolute;pointer-events:none;overflow:hidden;z-index:3;';
        host.appendChild(overlay);
      } else if (overlay.parentElement !== host) {
        host.appendChild(overlay);
      }
      const paneRect = paneEl.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      if (paneRect.width > 0 && paneRect.height > 0) {
        overlay.style.left = `${Math.round(paneRect.left - hostRect.left - host.clientLeft)}px`;
        overlay.style.top = `${Math.round(paneRect.top - hostRect.top - host.clientTop)}px`;
        overlay.style.width = `${Math.round(paneRect.width)}px`;
        overlay.style.height = `${Math.round(paneRect.height)}px`;
      }
      if (!__newsLabelResizeBound) {
        __newsLabelResizeBound = true;
        window.addEventListener('resize', () => {
          renderChartNewsLabels();
        });
      }
      return overlay;
    }

    function renderChartNewsLabels() {
      const overlay = getOrCreateNewsLabelLayer();
      if (!overlay) return;
      if (!allCandles.length || !latestNewsLabels.length) {
        overlay.innerHTML = '';
        return;
      }
      const rightScaleW = (chart.priceScale && typeof chart.priceScale('right').width === 'function')
        ? (chart.priceScale('right').width() || 66)
        : 66;
      const plotW = Math.max(80, overlay.clientWidth - rightScaleW);
      const plotH = Math.max(80, overlay.clientHeight - 28);
      const pillH = 16;

      const items = [];
      for (const m of latestNewsLabels) {
        const x = chart.timeScale().timeToCoordinate(m.time);
        const yHigh = candleSeries.priceToCoordinate(m.high);
        if (x == null || yHigh == null || x < 4 || x > plotW - 4) continue;
        items.push({ x, yHigh, time: m.time, text: m.text });
      }
      items.sort((a, b) => (a.x - b.x) || (a.time - b.time));

      const placed = [];
      let stemsHtml = '';
      let pillsHtml = '';

      for (const item of items) {
        const estW = Math.min(plotW - 8, Math.max(46, Math.round(item.text.length * 6.2 + 12)));
        const left = Math.min(Math.max(2, Math.round(item.x - estW / 2)), Math.max(2, plotW - estW - 2));
        const right = left + estW;
        let top = Math.min(plotH - pillH - 4, Math.max(2, Math.round(item.yHigh - 22 - pillH)));

        let guard = 0;
        while (guard++ < 12) {
          const hit = placed.find((r) => !(right + 3 <= r.left || left >= r.right + 3) && !(top + pillH + 3 <= r.top || top >= r.bottom + 3));
          if (!hit) break;
          const nextTop = hit.top - pillH - 4;
          if (nextTop < 2) {
            top = 2;
            break;
          }
          top = nextTop;
        }
        const bottom = top + pillH;
        placed.push({ left, right, top, bottom });

        const arrowTopY = Math.round(item.yHigh - 17);
        if (arrowTopY - bottom > 4 && item.x >= left + 3 && item.x <= right - 3) {
          stemsHtml += `<div style="position:absolute;left:${Math.round(item.x)}px;top:${bottom}px;width:1px;height:${arrowTopY - bottom}px;background:rgba(245,158,11,0.55);z-index:1;"></div>`;
        }

        pillsHtml += `<div style="position:absolute;left:${left}px;top:${top}px;height:${pillH}px;line-height:${pillH - 2}px;padding:0 5px;border-radius:4px;background:rgba(15,23,42,0.94);border:1px solid rgba(245,158,11,0.7);color:#fbbf24;font-family:system-ui,-apple-system,sans-serif;font-size:9.5px;font-weight:700;white-space:nowrap;z-index:2;box-sizing:border-box;">${escapeNewsLabelHtml(item.text)}</div>`;
      }

      overlay.innerHTML = stemsHtml + pillsHtml;
    }

    function renderBottomChartFlagPins() {
      const layer = document.getElementById('chartFlagLayer');
      if (!layer || !allCandles.length) return;
      const visible = allCandles.slice(0, currentIndex + 1);
      if (!visible.length) { layer.innerHTML = ''; return; }

      const maxEndTime = visible[visible.length - 1].time + 14400;
        const revealed = allEvents.filter((e) => e.time < maxEndTime);
        if (!revealed.length) { layer.innerHTML = ''; return; }

        // Kelompokkan berita ke candle H4 pemilik rentang waktu rilis [c.time, c.time + 14400)
        const buckets = new Map();
        for (const ev of revealed) {
          let barIdx = findCandleIndexForEvent(visible, ev.time);
          if (barIdx < 0) barIdx = visible.length - 1;
          const barTime = visible[barIdx].time;
          if (!buckets.has(barTime)) buckets.set(barTime, []);
          buckets.get(barTime).push(ev);
        }

        const layerW = layer.clientWidth || 320;
        const pinEntries = [];
        for (const [barTime, evs] of buckets.entries()) {
          const x = chart.timeScale().timeToCoordinate(barTime);
          if (x == null || x < 8 || x > layerW - 8) continue;
          pinEntries.push({ barTime, x, evs });
        }
        pinEntries.sort((a, b) => a.x - b.x);

        const MIN_PIN_GAP = 34;
        const clusters = [];
        for (const entry of pinEntries) {
          const last = clusters[clusters.length - 1];
          if (last && entry.x - last.anchorX < MIN_PIN_GAP) {
            last.evs.push(...entry.evs);
            last.sumX += entry.x;
            last.count += 1;
            last.anchorX = last.sumX / last.count;
          } else {
            clusters.push({ evs: entry.evs.slice(), sumX: entry.x, count: 1, anchorX: entry.x });
          }
        }

        const groupedList = [];
        let html = '';

        for (const cluster of clusters) {
          cluster.evs.sort((a, b) => a.time - b.time);
          const gIdx = groupedList.length;
          groupedList.push(cluster.evs);
          const titleEsc = cluster.evs.map((e) => e.title || e.category).join(' • ').replace(/"/g, '&quot;');
          html += `
            <button type="button" class="tv-flag-pin" data-flag-grp="${gIdx}" style="left:${cluster.anchorX.toFixed(1)}px;" title="${titleEsc}">
              <span class="tv-flag-circle">🇺🇸</span>
              <span class="tv-flag-count">${cluster.evs.length}</span>
            </button>
          `;
        }

      layer.innerHTML = html;
      layer.querySelectorAll('[data-flag-grp]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const grp = groupedList[Number(btn.dataset.flagGrp)];
          if (grp) openTvNewsCard(grp, grp[0].time);
        };
      });
    }

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
        renderBottomChartFlagPins();
        renderChartNewsLabels();
      });

    function renderReplayState(fullSeriesReset = true) {
      if (!allCandles.length) return;
      const visible = allCandles.slice(0, currentIndex + 1);
      const currentCandle = visible[visible.length - 1];
      if (fullSeriesReset) {
        candleSeries.setData(visible);
      }

      const candleEndLimit = currentCandle.time + 14400;
      const revealedEvents = allEvents.filter((e) => e.time < candleEndLimit);
      const newsLabelOverlay = getOrCreateNewsLabelLayer();
        const useOverlayLabels = Boolean(newsLabelOverlay);
        const markerByTime = new Map();
        for (const e of revealedEvents.slice(-40)) {
          const bIdx = findCandleIndexForEvent(visible, e.time);
          if (bIdx < 0) continue;
          const bar = visible[bIdx];
          const snapTime = bar.time;
          const catName = String(e.category || 'NEWS').trim();
          const label = e.actual && e.actual !== '-' ? `${catName} (${e.actual})` : catName;
          const cur = markerByTime.get(snapTime);
          if (!cur) {
            markerByTime.set(snapTime, {
              time: snapTime,
              high: bar.high,
              barIdx: bIdx,
              color: '#f59e0b',
              labels: [label]
            });
          } else if (!cur.labels.includes(label)) {
            cur.labels.push(label);
          }
        }
        latestNewsLabels = [];
        for (const m of markerByTime.values()) {
          for (const lbl of m.labels) {
            latestNewsLabels.push({
              time: m.time,
              high: m.high,
              barIdx: m.barIdx,
              text: lbl
            });
          }
        }
        const markers = Array.from(markerByTime.values())
          .sort((a, b) => a.time - b.time)
          .map((m) => ({
            time: m.time,
            position: 'aboveBar',
            color: m.color,
            shape: 'arrowDown',
            text: useOverlayLabels ? '' : m.labels.join(' | ')
          }));
        candleSeries.setMarkers(markers);

      if (!isLiveMode) {
        document.getElementById('simClock').textContent = formatWibH4Range(currentCandle.time);
        document.getElementById('dataSourceBadge').textContent = getMarketSessionWib(currentCandle.time);
        document.getElementById('simPrice').textContent = `${activeInstrument}: ${fmtPx(currentCandle.close)}`;
      }

      const barStartLimit = currentIndex > 0 ? allCandles[currentIndex - 1].time + 14400 : currentCandle.time;
        const releasedInBar = revealedEvents
          .filter((e) => e.time >= barStartLimit && e.time < candleEndLimit)
          .sort((a, b) => a.time - b.time);
        const alertBox = document.getElementById('newsAlertBox');

        if (releasedInBar.length) {
          const allHaveActual = releasedInBar.every((ev) => ev.actual != null && String(ev.actual).trim() !== '' && String(ev.actual).trim() !== '-');
          alertBox.style.display = 'block';
          alertBox.style.borderColor = allHaveActual ? 'rgba(245, 158, 11, 0.55)' : 'rgba(56, 189, 248, 0.55)';
          alertBox.innerHTML = releasedInBar
            .map((ev) => {
              const hasAct = ev.actual != null && String(ev.actual).trim() !== '' && String(ev.actual).trim() !== '-';
              return hasAct
                ? `📰 <strong>RILIS ${formatWib(ev.time)}: [${ev.category}] ${ev.title}</strong> • Act: <strong>${ev.actual}</strong> | Fc: ${ev.forecast} | Prev: ${ev.previous}`
                : `⏳ <strong>JADWAL ${formatWib(ev.time)}: [${ev.category}] ${ev.title}</strong> • Fc: <strong>${ev.forecast}</strong> | Prev: ${ev.previous}`;
            })
            .join('<br>');
        } else {
          alertBox.style.display = 'none';
        }

      updateHudAndPositions(currentCandle);
        renderBottomChartFlagPins();
        renderChartNewsLabels();
        requestAnimationFrame(() => renderChartNewsLabels());
    }

    function updateHudAndPositions(currentCandle) {
      document.getElementById('barCounter').textContent = `${currentIndex + 1} / ${allCandles.length}`;

      const buyPx = isLiveMode && latestQuote.ask ? latestQuote.ask : currentCandle.close;
      const sellPx = isLiveMode && latestQuote.bid ? latestQuote.bid : currentCandle.close;
      document.getElementById('buyPriceTag').textContent = `${fmtPx(buyPx)}`;
      document.getElementById('sellPriceTag').textContent = `${fmtPx(sellPx)}`;

      let floatingUsd = 0;
      const openListEl = document.getElementById('openPositionsList');
      if (!openPositions.length) {
        openListEl.innerHTML = '<div style="font-size:11.5px;color:var(--muted);padding:8px 0;">Belum ada posisi aktif.</div>';
      } else {
        openListEl.innerHTML = openPositions.map((pos) => {
          const exitRef = pos.side === 'BUY' ? sellPx : buyPx;
          const diff = pos.side === 'BUY' ? (exitRef - pos.entryPrice) : (pos.entryPrice - exitRef);
          const __opCfg = getInstCfg(pos.instrument || activeInstrument);
          const pips = Number((diff / __opCfg.pipSize).toFixed(1));
          const usd = Number((pips * __opCfg.pipValuePerLot * pos.lot).toFixed(2));
          floatingUsd += usd;
          const color = usd >= 0 ? 'var(--green)' : 'var(--red)';
          return `
            <div class="pos-item mono">
              <div>
                <strong class="${pos.side === 'BUY' ? 'badge-buy' : 'badge-sell'}">${pos.side} ${pos.lot}</strong>
                <span>@ ${fmtPx(pos.entryPrice, __opCfg.code)}</span>
                <div style="font-size:10px;color:var(--muted);">${pos.beTriggered ? '<span style="color:#f59e0b;font-weight:700;">🛡️ BE</span>' : 'SL'}: ${fmtPx(pos.slPrice, __opCfg.code)} | TP: ${fmtPx(pos.tpPrice, __opCfg.code)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <strong style="color:${color};">${pips >= 0 ? '+' : ''}${pips}p (${usd >= 0 ? '+$' : '-$'}${Math.abs(usd).toFixed(2)})</strong>
                <button class="btn" data-close-id="${pos.id}" style="padding:4px 8px;font-size:10.5px;">Tutup</button>
              </div>
            </div>
          `;
        }).join('');

        openListEl.querySelectorAll('[data-close-id]').forEach((btn) => {
          btn.onclick = () => {
            const id = Number(btn.dataset.closeId);
            const pos = openPositions.find((p) => p.id === id);
            if (pos) {
              pushStateSnapshot();
              const closePx = pos.side === 'BUY' ? sellPx : buyPx;
              closePosition(pos, closePx, isLiveMode ? Math.floor(Date.now() / 1000) : currentCandle.time, 'MANUAL', true, true);
              updateHudAndPositions(currentCandle);
            }
          };
        });
      }

      const equity = Number((balance + floatingUsd).toFixed(2));
      const __canMarkOpen = openPositions.every((p) => !p.entryTime || (currentCandle && currentCandle.time >= p.entryTime - 14400));
      if (closedTrades.length === 0 && openPositions.length === 0) {
        peakEquity = Math.max(INITIAL_BALANCE, balance);
        maxDrawdownPct = 0;
      } else if (!window.__IS_APPLYING_SESSION__ && (openPositions.length === 0 || __canMarkOpen)) {
        if (equity > peakEquity) peakEquity = equity;
        const ddPct = peakEquity > 0 ? Math.min(100, Math.max(0, ((peakEquity - equity) / peakEquity) * 100)) : 0;
        if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
      }
      window.__SIM_LIVE_METRICS__ = {
        initialBalance: INITIAL_BALANCE,
        balance,
        floatingUsd: Number(floatingUsd.toFixed(2)),
        equity,
        peakEquity,
        maxDrawdownPct,
        openCount: openPositions.length,
        closedCount: closedTrades.length,
        rangeKey: activeRangeKey
      };

      document.getElementById('acctBalance').textContent = `$${balance.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
      document.getElementById('acctEquity').textContent = `$${equity.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
      const floatEl = document.getElementById('acctFloat');
      floatEl.textContent = `${floatingUsd >= 0 ? '+$' : '-$'}${Math.abs(floatingUsd).toFixed(2)}`;
      floatEl.style.color = floatingUsd >= 0 ? 'var(--green)' : 'var(--red)';
      document.getElementById('openCount').textContent = String(openPositions.length);

      updateAnalytics();
    }

    function updateAnalytics() {
      const total = closedTrades.length;
      const wins = closedTrades.filter((t) => t.pnl > 0);
      const losses = closedTrades.filter((t) => t.pnl < 0);
      const winRate = (wins.length + losses.length) ? (wins.length / (wins.length + losses.length)) * 100 : 0;
      const netPips = closedTrades.reduce((acc, t) => acc + t.pips, 0);
      const grossProfit = wins.reduce((acc, t) => acc + t.pnl, 0);
      const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.pnl, 0));
      const pf = grossLoss > 0 ? (grossProfit / grossLoss) : (grossProfit > 0 ? 99.9 : 0);
      const avgHold = total ? (closedTrades.reduce((acc, t) => acc + t.barsHeld, 0) / total) : 0;

      document.getElementById('statWinRate').textContent = `${winRate.toFixed(1)}%`;
      const pipsEl = document.getElementById('statNetPips');
      pipsEl.textContent = `${netPips >= 0 ? '+' : ''}${netPips.toFixed(1)}`;
      pipsEl.style.color = netPips >= 0 ? 'var(--green)' : 'var(--red)';
      document.getElementById('statPF').textContent = pf.toFixed(2);
      const __shownDd = (closedTrades.length === 0 && openPositions.length === 0) ? 0 : maxDrawdownPct;
      document.getElementById('statDD').textContent = `${__shownDd.toFixed(2)}%`;
      if (typeof window.__REFRESH_MYFXBOOK_ANALYTICS__ === 'function' && !window.__IN_MFX__) {
        window.__IN_MFX__ = true;
        try { window.__REFRESH_MYFXBOOK_ANALYTICS__(INITIAL_BALANCE, closedTrades); } finally { window.__IN_MFX__ = false; }
      }
      if (typeof window.__REFRESH_THREE_NEWS__ === 'function') {
        const __t0 = closedTrades[0];
        const __newsSig = closedTrades.length + '|' + (__t0 ? (__t0.id + ':' + (__t0.exitTime ?? '') + ':' + __t0.pnl + ':' + __t0.reason + ':' + (__t0.pureDirectLoss ? 1 : 0)) : '');
        if (window.__LAST_THREE_NEWS_SIG__ !== __newsSig) {
          window.__LAST_THREE_NEWS_SIG__ = __newsSig;
          try { window.__REFRESH_THREE_NEWS__(); } catch (_) {}
        }
      }
      document.getElementById('statTrades').textContent = String(total);
      document.getElementById('statHold').textContent = `${avgHold.toFixed(1)} bar`;

      const tbody = document.getElementById('closedTradesBody');
      if (!total) {
        tbody.innerHTML = '<tr><td colspan="9" style="color:var(--muted);text-align:center;">Belum ada transaksi selesai.</td></tr>';
      } else {
        tbody.innerHTML = closedTrades.map((t) => `
          <tr>
            <td>#${t.id}</td>
            <td class="${t.side === 'BUY' ? 'badge-buy' : 'badge-sell'}">${t.side}</td>
            <td>${t.lot}</td>
            <td>${formatWib(t.entryTime)}</td>
            <td>${fmtPx(t.entryPrice, t.instrument || activeInstrument)}</td>
            <td>${fmtPx(t.exitPrice, t.instrument || activeInstrument)}</td>
            <td>${t.reason}</td>
            <td style="color:${t.pips >= 0 ? 'var(--green)' : 'var(--red)'};">${t.pips >= 0 ? '+' : ''}${t.pips}</td>
            <td style="color:${t.pnl >= 0 ? 'var(--green)' : 'var(--red)'};">${t.pnl >= 0 ? '+$' : '-$'}${Math.abs(t.pnl).toFixed(2)}</td>
          </tr>
        `).join('');
      }

      drawEquityCurve();
    }

    function drawEquityCurve() {
      if (window.__MYFXBOOK_OWNS_CANVAS__) return;
      const canvas = document.getElementById('equityCanvas');
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 340;
      const cssH = canvas.clientHeight || 135;
      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
      }

      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, 0, cssW, cssH);
      const eqNums = __normalizeEqNumsSim(equityHistory, INITIAL_BALANCE, balance);
      if (openPositions.length > 0 && window.__SIM_LIVE_METRICS__ && Number.isFinite(window.__SIM_LIVE_METRICS__.equity)) {
        eqNums.push(window.__SIM_LIVE_METRICS__.equity);
      }
      if (eqNums.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '11px monospace';
        ctx.fillText('Kurva ekuitas tampil setelah transaksi ditutup', 14, cssH / 2);
        ctx.restore();
        return;
      }

      const minVal = Math.min(...eqNums, INITIAL_BALANCE) * 0.998;
      const maxVal = Math.max(...eqNums, INITIAL_BALANCE) * 1.002;
      const span = Math.max(1, maxVal - minVal);
      const lastVal = eqNums[eqNums.length - 1];
      const isUp = lastVal >= INITIAL_BALANCE;

      ctx.strokeStyle = isUp ? '#10b981' : '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      eqNums.forEach((val, idx) => {
        const x = 12 + (idx / (eqNums.length - 1)) * (cssW - 24);
        const y = cssH - 14 - ((val - minVal) / span) * (cssH - 28);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }

    async function saveReplayToNeon() {
      const btn = document.getElementById('saveNeonBtn');
      btn.disabled = true;
      btn.textContent = '...';
      try {
        const totalTrades = closedTrades.length;
        const wins = closedTrades.filter((t) => t.pnl > 0).length;
        const winRate = (() => {
          const d = closedTrades.filter((t) => { const v = Number(t.pnl ?? t.profit ?? 0); return v > 0 || v < 0; }).length;
          return d ? Number(((wins / d) * 100).toFixed(2)) : 0;
        })();
        const netPips = Number(closedTrades.reduce((a, t) => a + t.pips, 0).toFixed(1));
        const period = `${appliedStartIso} s/d ${appliedEndIso}`;

        const res = await fetch('/api/db-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `${isLiveMode ? 'Live' : 'Replay'} ${activeInstrument} H4 • ${period}`,
            dateRange: period,
            totalTrades,
            winRate,
            netPips,
            notes: `Max DD: ${maxDrawdownPct.toFixed(2)}% | Akhir Balance: $${balance.toFixed(2)}`,
            payload: { mode: isLiveMode ? 'live-realtime' : 'market-replay', closedTrades: closedTrades.slice(0, 50) }
          })
        });
        const json = await res.json();
        if (!json.ok) throw new Error(json.error || 'Gagal menyimpan');
        const link = `${window.location.origin}/simulator.html?share=${json.item.id}`;
        navigator.clipboard?.writeText(link).catch(() => {});
        showToast(`Tersimpan ke Neon (#${json.item.id}) & tautan disalin!`);
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = '☁️ Neon';
      }
    }

    function takeReplaySnapshot() {
      const c = chartEl.querySelector('canvas');
      if (!c) return;
      const link = document.createElement('a');
      link.download = `${activeInstrument}-${isLiveMode ? 'Live' : 'Replay'}-${Date.now()}.png`;
      link.href = c.toDataURL('image/png');
      link.click();
      showToast('Snapshot PNG diunduh!');
    }

    document.querySelectorAll('[data-lot]').forEach((chip) => {
      chip.onclick = () => {
        document.querySelectorAll('[data-lot]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        document.getElementById('lotInput').value = chip.dataset.lot;
        const __lVal = Number(chip.dataset.lot);
        if (Number.isFinite(__lVal) && __lVal >= 0.01) {
          saveOrderPrefsForPair(activeInstrument, { lot: __lVal });
        }
      };
    });

    document.querySelectorAll('[data-rr]').forEach((chip) => {
      chip.onclick = () => {
        document.querySelectorAll('[data-rr]').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const [sl, tp] = chip.dataset.rr.split(',');
        document.getElementById('slPipsInput').value = sl;
        document.getElementById('tpPipsInput').value = tp;
        const __cfgRr = getInstCfg(activeInstrument);
        const __slN = Number(sl);
        const __tpN = Number(tp);
        if (Number.isFinite(__slN) && __slN >= __cfgRr.slMin && Number.isFinite(__tpN) && __tpN >= __cfgRr.slMin) {
          saveOrderPrefsForPair(activeInstrument, { sl: __slN, tp: __tpN });
        }
      };
    });

    document.getElementById('risk1PctChip').onclick = () => {
      const __rCfg = getInstCfg(activeInstrument);
      const slPips = Math.max(__rCfg.slMin, Number(document.getElementById('slPipsInput').value || __rCfg.defaultSl));
      const riskUsd = balance * 0.01;
      const calcLot = Math.max(0.01, Number((riskUsd / (slPips * __rCfg.pipValuePerLot)).toFixed(2)));
      document.getElementById('lotInput').value = calcLot.toFixed(2);
      saveOrderPrefsForPair(activeInstrument, { lot: calcLot });
      syncOrderChipsActiveState(__rCfg, slPips, document.getElementById('tpPipsInput')?.value, calcLot);
      showToast('Auto 1% Risk ($' + riskUsd.toFixed(0) + '): ' + calcLot.toFixed(2) + ' lot');
    };

    const __bindOrderInputPref = (elId, fieldKey) => {
      const el = document.getElementById(elId);
      if (!el) return;
      const saveField = () => {
        const __iCfg = getInstCfg(activeInstrument);
        const raw = Number(el.value);
        const minOk = fieldKey === 'lot' ? 0.01 : __iCfg.slMin;
        if (Number.isFinite(raw) && raw >= minOk) {
          const patch = {};
          patch[fieldKey] = raw;
          saveOrderPrefsForPair(__iCfg.code, patch);
        }
        syncOrderChipsActiveState(
          __iCfg,
          document.getElementById('slPipsInput')?.value,
          document.getElementById('tpPipsInput')?.value,
          document.getElementById('lotInput')?.value
        );
      };
      el.addEventListener('input', saveField);
      el.addEventListener('change', saveField);
    };
    __bindOrderInputPref('slPipsInput', 'sl');
    __bindOrderInputPref('tpPipsInput', 'tp');
    __bindOrderInputPref('lotInput', 'lot');

    document.getElementById('beAllBtn').onclick = () => {
      const cur = allCandles[currentIndex];
      if (!cur || !openPositions.length) return;
      let moved = 0;
      openPositions.forEach((pos) => {
        const inProfit = pos.side === 'BUY' ? cur.close > pos.entryPrice : cur.close < pos.entryPrice;
        if (inProfit && pos.slPrice !== pos.entryPrice) {
          clearPriceLines(pos);
          pos.slPrice = pos.entryPrice;
          attachPriceLines(pos);
          moved++;
        }
      });
      updateHudAndPositions(cur);
      showToast(moved ? `${moved} posisi digeser ke Breakeven!` : 'Belum ada posisi profit untuk BE.', !moved);
    };

    document.getElementById('closeAllBtn').onclick = () => {
      const cur = allCandles[currentIndex];
      if (!cur || !openPositions.length) return;
      pushStateSnapshot();
      const t = isLiveMode ? Math.floor(Date.now() / 1000) : cur.time;
      [...openPositions].forEach((pos) => closePosition(pos, cur.close, t, 'CLOSE ALL', true, false));
      persistJournalNow(true);
      updateHudAndPositions(cur);
      showToast('Semua posisi ditutup & disimpan permanen.');
    };

    document.getElementById('clearJournalBtn').onclick = () => {
      if (!closedTrades.length) return;
      if (!confirm(`Hapus seluruh riwayat jurnal transaksi tertutup dan kembalikan Balance ke $${INITIAL_BALANCE.toLocaleString('en-US')}?`)) return;
      closedTrades = [];
      balance = INITIAL_BALANCE;
      peakEquity = INITIAL_BALANCE;
      maxDrawdownPct = 0;
      equityHistory = [INITIAL_BALANCE];
      nextOrderId = 1;
      localStorage.removeItem(STORAGE_KEY);
      const cur = allCandles[currentIndex];
      if (cur) updateHudAndPositions(cur);
      document.getElementById('persistStatusBadge').textContent = '💾 Tersimpan (0 Trade)';
      showToast('Jurnal transaksi dibersihkan.');
    };

    document.getElementById('eventJumpSelect').onchange = (e) => {
      if (e.target.value !== '') jumpToEventIndex(Number(e.target.value));
    };
    document.getElementById('nextNewsBtn').onclick = jumpToNextNewsEvent;
    document.getElementById('liveModeBtn').onclick = toggleLiveMode;
    document.getElementById('resetPosBtn').onclick = resetOpenPositionsOnly;
    document.getElementById('stepNextBtn').onclick = stepForward;
    document.getElementById('stepBackBtn').onclick = stepBackward;
    document.getElementById('playPauseBtn').onclick = togglePlay;
    document.getElementById('speedSelect').onchange = () => {
      if (playTimer) { stopPlayback(); togglePlay(); }
    };
    document.getElementById('buyMarketBtn').onclick = () => openMarketOrder('BUY');
    document.getElementById('sellMarketBtn').onclick = () => openMarketOrder('SELL');
    document.getElementById('saveNeonBtn').onclick = saveReplayToNeon;
    document.getElementById('snapReplayBtn').onclick = takeReplaySnapshot;

    const __autoBeEl = document.getElementById('simAutoBeToggle');
    if (__autoBeEl) {
      try { __autoBeEl.checked = localStorage.getItem('xau_sim_auto_be_v1') === '1'; } catch (_) {}
      __autoBeEl.onchange = () => {
        try { localStorage.setItem('xau_sim_auto_be_v1', __autoBeEl.checked ? '1' : '0'); } catch (_) {}
        showToast(__autoBeEl.checked ? '🛡️ Auto-BE aktif: SL otomatis ke entry saat hit 1:1.' : 'Auto-BE dimatikan.');
      };
    }
    const __flipEl = document.getElementById('simFlipCloseToggle');
    if (__flipEl) {
      try { __flipEl.checked = localStorage.getItem('xau_sim_flip_close_v1') === '1'; } catch (_) {}
      __flipEl.onchange = () => {
        try { localStorage.setItem('xau_sim_flip_close_v1', __flipEl.checked ? '1' : '0'); } catch (_) {}
        showToast(__flipEl.checked ? '🔄 Tutup Lawan aktif: posisi berlawanan ditutup saat buka arah baru.' : 'Tutup Lawan dimatikan.');
      };
    }

    initCalendarSelects();
    loadMarketData();
  

// === ISOLATED EQUITY & DRAWDOWN RECALCULATOR ===
window.__SYNC_ISOLATED_ANALYTICS__ = function (initBalOverride, tradesOverride) {
  const initBal = Number(initBalOverride ?? (typeof INITIAL_BALANCE !== 'undefined' ? INITIAL_BALANCE : (typeof startBalance !== 'undefined' ? startBalance : 10000))) || 10000;
  const trades = Array.isArray(tradesOverride)
    ? tradesOverride
    : ((typeof closedTrades !== 'undefined' && Array.isArray(closedTrades)) ? closedTrades
      : ((typeof tradeHistory !== 'undefined' && Array.isArray(tradeHistory)) ? tradeHistory : []));

  const ordered = trades.slice();
  if (ordered.length > 1) {
    const getTs = (t) => {
      const raw = t?.exitTime ?? t?.closeTime ?? t?.entryTime ?? t?.openTime ?? 0;
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e11 ? raw / 1000 : raw;
      if (typeof parseEpochSecSafe === 'function') return parseEpochSecSafe(raw) || 0;
      return 0;
    };
    const t0 = getTs(ordered[0]);
    const tLast = getTs(ordered[ordered.length - 1]);
    if (t0 > 0 && tLast > 0 && t0 > tLast) ordered.reverse();
  }

  const rebuiltNums = [initBal];
  const rebuiltPoints = [{ equity: initBal, balance: initBal, tradeIndex: 0 }];
  let runBal = initBal;
  let peak = initBal;
  let maxDdPct = 0;

  for (let i = 0; i < ordered.length; i++) {
    const pnl = Number(ordered[i]?.pnl ?? ordered[i]?.profit ?? 0) || 0;
    runBal = Number((runBal + pnl).toFixed(2));
    if (runBal > peak) peak = runBal;
    const dd = peak > 0 ? ((peak - runBal) / peak) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
    rebuiltNums.push(runBal);
    rebuiltPoints.push({ equity: runBal, balance: runBal, tradeIndex: i + 1 });
  }

  const liveM = (typeof window !== 'undefined' && window.__SIM_LIVE_METRICS__) ? window.__SIM_LIVE_METRICS__ : null;
  const openCount = liveM ? Number(liveM.openCount || 0) : 0;
  if (openCount > 0 && Number.isFinite(liveM.equity)) {
    if (liveM.equity > peak) peak = liveM.equity;
    const liveDd = peak > 0 ? ((peak - liveM.equity) / peak) * 100 : 0;
    if (liveDd > maxDdPct) maxDdPct = liveDd;
  }
  if (ordered.length === 0 && openCount === 0) {
    peak = initBal;
    maxDdPct = 0;
  } else if (tradesOverride === undefined && liveM && Number.isFinite(liveM.maxDrawdownPct) && liveM.maxDrawdownPct > maxDdPct) {
    maxDdPct = liveM.maxDrawdownPct;
  }

  if (typeof peakBalance !== 'undefined') peakBalance = peak;
  if (typeof peakEquity !== 'undefined') peakEquity = peak;
  if (typeof maxBalance !== 'undefined') maxBalance = peak;
  if (typeof maxEquity !== 'undefined') maxEquity = peak;
  if (typeof maxDrawdown !== 'undefined') maxDrawdown = maxDdPct;
  if (typeof maxDrawdownPct !== 'undefined') maxDrawdownPct = maxDdPct;

  if (typeof equityHistory !== 'undefined' && Array.isArray(equityHistory)) {
    equityHistory.length = 0;
    rebuiltNums.forEach((n) => equityHistory.push(n));
  }
  if (typeof equityCurve !== 'undefined' && Array.isArray(equityCurve)) {
    equityCurve.length = 0;
    rebuiltPoints.forEach((pt) => equityCurve.push(pt));
  }

  // Perbarui langsung #statDD (MAX DRAWDOWN)
  const ddEl = document.getElementById('statDD');
  const targetDdText = `${maxDdPct.toFixed(2)}%`;
  if (ddEl) {
    if (ddEl.textContent.trim() !== targetDdText) {
      ddEl.textContent = targetDdText;
    }
    ddEl.style.color = maxDdPct > 0 ? 'var(--red, #f87171)' : 'var(--text, #e2e8f0)';
  }

  // Gambar ulang grafik kurva ekuitas (<svg> / <canvas>) di dalam .card milik #statDD
  const analyticsCard = ddEl ? ddEl.closest('.card') : null;
  if (analyticsCard) {
    const svgEl = analyticsCard.querySelector('svg');
    if (svgEl) {
      const w = Number(svgEl.getAttribute('width')) || svgEl.clientWidth || 320;
      const h = Number(svgEl.getAttribute('height')) || svgEl.clientHeight || 110;
      const padX = 10;
      const padY = 16;

      if (trades.length === 0) {
        const midY = (h / 2).toFixed(1);
        svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svgEl.innerHTML = `
          <line x1="${padX}" y1="${midY}" x2="${w - padX}" y2="${midY}"
                stroke="#475569" stroke-width="2" stroke-dasharray="4 4" />
          <circle cx="${padX}" cy="${midY}" r="3.5" fill="#94a3b8" />
        `;
      } else {
        const vals = rebuiltPoints.map((p) => p.equity);
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const span = Math.max(maxV - minV, 1);
        const stepX = (w - padX * 2) / Math.max(vals.length - 1, 1);
        const pts = vals.map((v, idx) => {
          const x = (padX + idx * stepX).toFixed(1);
          const y = (h - padY - ((v - minV) / span) * (h - padY * 2)).toFixed(1);
          return `${x},${y}`;
        }).join(' ');
        const strokeColor = runBal >= initBal ? '#22c55e' : '#ef4444';
        svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svgEl.innerHTML = `
          <polyline fill="none" stroke="${strokeColor}" stroke-width="2.2"
                    stroke-linejoin="round" stroke-linecap="round" points="${pts}" />
        `;
      }
    }

    const canvasEl = analyticsCard.querySelector('canvas');
    if (canvasEl) {
      const ctx = canvasEl.getContext('2d');
      if (ctx) {
        const cw = canvasEl.width || canvasEl.clientWidth || 320;
        const ch = canvasEl.height || canvasEl.clientHeight || 110;
        ctx.clearRect(0, 0, cw, ch);
        if (trades.length === 0) {
          ctx.save();
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(10, ch / 2);
          ctx.lineTo(cw - 10, ch / 2);
          ctx.stroke();
          ctx.restore();
        } else {
          const vals = rebuiltPoints.map((p) => p.equity);
          const minV = Math.min(...vals);
          const maxV = Math.max(...vals);
          const span = Math.max(maxV - minV, 1);
          const padX = 10;
          const padY = 14;
          const stepX = (cw - padX * 2) / Math.max(vals.length - 1, 1);
          ctx.save();
          ctx.strokeStyle = runBal >= initBal ? '#22c55e' : '#ef4444';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          vals.forEach((v, idx) => {
            const x = padX + idx * stepX;
            const y = ch - padY - ((v - minV) / span) * (ch - padY * 2);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }
};

// === INTERNAL SESSION ISOLATION BRIDGE ===
window.__XAU_SIM_BRIDGE__ = {
  getState() {
    const bal = (typeof balance !== 'undefined') ? Number(balance) : 10000;
    const initBal = (typeof INITIAL_BALANCE !== 'undefined') ? Number(INITIAL_BALANCE) : 10000;
    const trades = (typeof closedTrades !== 'undefined' && Array.isArray(closedTrades)) ? closedTrades.filter((t) => t && typeof t === 'object' && !Array.isArray(t)) : [];
    const pos = (typeof openPositions !== 'undefined' && Array.isArray(openPositions)) ? openPositions : [];
    const idx = (typeof currentIndex !== 'undefined') ? Number(currentIndex) : 0;
    const startEl = document.getElementById('startDate');
    const endEl = document.getElementById('endDate');
    const liveStartIso = (typeof appliedStartIso !== 'undefined' && appliedStartIso) ? appliedStartIso : (startEl ? startEl.value : '');
    const liveEndIso = (typeof appliedEndIso !== 'undefined' && appliedEndIso) ? appliedEndIso : (endEl ? endEl.value : '');
    const livePeak = (typeof peakEquity !== 'undefined' && Number.isFinite(Number(peakEquity))) ? Number(peakEquity) : bal;
    const liveDd = (typeof maxDrawdownPct !== 'undefined' && Number.isFinite(Number(maxDrawdownPct))) ? Number(maxDrawdownPct) : 0;
    const liveRangeCursor = (typeof rangeStartCursor !== 'undefined' && Number.isFinite(Number(rangeStartCursor))) ? Number(rangeStartCursor) : 0;
    return {
      instrument: activeInstrument,
      balance: bal,
      initialBalance: initBal,
      peakEquity: livePeak,
      maxDrawdownPct: liveDd,
      closedTrades: JSON.parse(JSON.stringify(trades)),
      openPositions: JSON.parse(JSON.stringify(pos)),
      currentIndex: idx,
      rangeStartCursor: liveRangeCursor,
      appliedStartIso: liveStartIso,
      appliedEndIso: liveEndIso
    };
  },
  getCandlesAndEvents() {
    const candles = (typeof allCandles !== 'undefined' && Array.isArray(allCandles)) ? allCandles : [];
    const events = (typeof allEvents !== 'undefined' && Array.isArray(allEvents) && allEvents.length ? allEvents : null) || (typeof combinedEvents !== 'undefined' && Array.isArray(combinedEvents) && combinedEvents.length ? combinedEvents : null) || (typeof rawArchiveEvents !== 'undefined' && Array.isArray(rawArchiveEvents) && rawArchiveEvents.length ? rawArchiveEvents : null) || (typeof revealedEvents !== 'undefined' && Array.isArray(revealedEvents) && revealedEvents.length ? revealedEvents : null) || [];
    return { candles, events };
  },
  applyState(ses, shouldReloadRange) {
    if (!ses || typeof ses !== 'object') return;
    window.__IS_APPLYING_SESSION__ = true;
    try {
      const initBal = (Number.isFinite(Number(ses.initialBalance)) && Number(ses.initialBalance) > 0) ? Number(ses.initialBalance) : 10000;
      const targetTrades = Array.isArray(ses.closedTrades) ? JSON.parse(JSON.stringify(ses.closedTrades)).filter((t) => t && typeof t === 'object' && !Array.isArray(t)) : [];
      const __targetInst = ses.instrument
        ? resolveSimPair(ses.instrument)
        : (targetTrades[0]?.instrument
            ? resolveSimPair(targetTrades[0].instrument)
            : (targetTrades[0] && Number(targetTrades[0].entryPrice) > 0 && Number(targetTrades[0].entryPrice) < 50 ? 'EURUSD' : 'XAUUSD'));
      const __pairSwitchedInSession = typeof activeInstrument !== 'undefined' && __targetInst !== activeInstrument;
      if (typeof setActiveInstrument === 'function') {
        setActiveInstrument(__targetInst, { fromSession: true, keepInputs: !__pairSwitchedInSession });
      }
      const netPnl = targetTrades.reduce((acc, t) => acc + (Number(t && (t.pnl ?? t.profit ?? 0)) || 0), 0);
      const exactBal = targetTrades.length ? Number((initBal + netPnl).toFixed(2)) : ((ses.balance !== null && ses.balance !== undefined && ses.balance !== '' && Number.isFinite(Number(ses.balance))) ? Number(ses.balance) : initBal);

      INITIAL_BALANCE = initBal;
      if (typeof balance !== 'undefined') balance = exactBal;

      if (typeof closedTrades !== 'undefined' && Array.isArray(closedTrades)) { closedTrades.length = 0; targetTrades.forEach((t) => closedTrades.push(t)); }
      const __eqCurve = [initBal];
      let __runningEq = initBal;
      const __toEqMs = (tr) => {
        const raw = tr && (tr.closeTime ?? tr.closedAt ?? tr.exitTime ?? tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp);
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
        if (typeof raw === 'string') { const p = Date.parse(raw); if (Number.isFinite(p)) return p; }
        return null;
      };
      const __eqTrades = targetTrades.slice();
      const __tFirst = __eqTrades.length > 1 ? __toEqMs(__eqTrades[0]) : null;
      const __tLast = __eqTrades.length > 1 ? __toEqMs(__eqTrades[__eqTrades.length - 1]) : null;
      if (__tFirst !== null && __tLast !== null && __tFirst !== __tLast) {
        __eqTrades.sort((a, b) => {
          const ta = __toEqMs(a), tb = __toEqMs(b);
          if (ta !== null && tb !== null && ta !== tb) return ta - tb;
          return 0;
        });
      } else if (__eqTrades.length > 1) {
        __eqTrades.reverse();
      }
      __eqTrades.forEach((t) => {
        __runningEq += (Number(t && (t.pnl ?? t.profit ?? 0)) || 0);
        __eqCurve.push(Number(__runningEq.toFixed(2)));
      });
      if (typeof equityHistory !== 'undefined' && Array.isArray(equityHistory)) {
        equityHistory.length = 0;
        __eqCurve.forEach((v) => equityHistory.push(v));
      }
      let __maxEq = targetTrades.length === 0 ? Math.max(initBal, exactBal) : initBal;
      let __rebuiltMaxDd = 0;
      for (let __i = 0; __i < __eqCurve.length; __i++) {
        const __v = __eqCurve[__i];
        if (__v > __maxEq) __maxEq = __v;
        if (__maxEq > 0) {
          const __dd = ((__maxEq - __v) / __maxEq) * 100;
          if (__dd > __rebuiltMaxDd) __rebuiltMaxDd = __dd;
        }
      }
      if (typeof peakEquity !== 'undefined') peakEquity = __maxEq;
      if (typeof maxDrawdownPct !== 'undefined') {
        maxDrawdownPct = targetTrades.length === 0 ? 0 : Math.min(100, __rebuiltMaxDd);
      }
      if (typeof stateHistoryStack !== 'undefined' && Array.isArray(stateHistoryStack)) { stateHistoryStack.length = 0; }

      if (typeof openPositions !== 'undefined' && Array.isArray(openPositions)) {
        openPositions.length = 0;
        if (Array.isArray(ses.openPositions)) {
          ses.openPositions.forEach((p) => openPositions.push(p));
        }
      }

      // Bersihkan juga seluruh key localStorage jurnal lama agar tidak menyuntikkan baris sesi lain
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /journal|closed.?trade|trade.?history/i.test(k) && k !== 'auto_bt_xau_replay_isolated_sessions_v1' && k !== 'xau_replay_isolated_sessions_v1') {
            localStorage.setItem(k, JSON.stringify(targetTrades));
          }
        }
      } catch (_) {}

      const startEl = document.getElementById('startDate');
      const endEl = document.getElementById('endDate');
      if (startEl && ses.appliedStartIso) startEl.value = ses.appliedStartIso;
      if (endEl && ses.appliedEndIso) endEl.value = ses.appliedEndIso;

      if (shouldReloadRange && typeof applySelectedDateRange === 'function') {
        try { applySelectedDateRange(false); } catch (_) {}
      }
      if (typeof currentIndex !== 'undefined' && Number.isFinite(Number(ses.currentIndex)) && Number(ses.currentIndex) > 0) {
        currentIndex = Number(ses.currentIndex);
      }

      if (typeof hydratePersistentJournal === 'function') { try { hydratePersistentJournal(); } catch (_) {} }
    if (typeof persistJournalNow === 'function') { try { persistJournalNow(); } catch (_) {} }
    if (typeof syncJournalToNeonSilent === 'function') { try { syncJournalToNeonSilent(); } catch (_) {} }
      if (typeof renderReplayState === 'function') {
        try { renderReplayState(); } catch (_) {}
      }
      if (typeof window.__ENFORCE_JOURNAL_DOM__ === 'function') {
        try { window.__ENFORCE_JOURNAL_DOM__(targetTrades); } catch (_) {}
      }
      if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
        try { window.__SYNC_ISOLATED_ANALYTICS__(initBal, targetTrades); } catch (_) {}
      }
    } finally {
      setTimeout(() => { window.__IS_APPLYING_SESSION__ = false; }, 450);
    }
  }
};


// === LIVE TRADE NORMALIZER, SANITIZER & JOURNAL CLEAR ENGINE ===
(function () {
  function getCoreClosedTradesRef() {
    try {
      if (true && typeof closedTrades !== 'undefined' && Array.isArray(closedTrades)) {
        return closedTrades;
      }
    } catch (_) {}
    if (window.__XAU_SIM_BRIDGE__ && window.__XAU_SIM_BRIDGE__.getState) {
      const st = window.__XAU_SIM_BRIDGE__.getState();
      if (st && Array.isArray(st.closedTrades)) return st.closedTrades;
    }
    return null;
  }

  function setCoreClosedTradesArr(cleanArr) {
    const ref = getCoreClosedTradesRef();
    if (ref && Array.isArray(ref)) {
      ref.length = 0;
      for (let i = 0; i < cleanArr.length; i++) ref.push(cleanArr[i]);
    }
    if (window.__XAU_SIM_BRIDGE__ && typeof window.__XAU_SIM_BRIDGE__.setState === 'function') {
      try { window.__XAU_SIM_BRIDGE__.setState({ closedTrades: cleanArr }); } catch (_) {}
    }
  }

  function getCoreInitBal() {
    try {
      if (typeof INITIAL_BALANCE !== 'undefined') {
        return Number(INITIAL_BALANCE) || 10000;
      }
    } catch (_) {}
    return 10000;
  }

  function setCoreBal(val) {
    const num = Number(val) || 10000;
    try {
      if (true && typeof balance !== 'undefined') {
        balance = num;
      }
    } catch (_) {}
    if (window.__XAU_SIM_BRIDGE__ && typeof window.__XAU_SIM_BRIDGE__.setState === 'function') {
      try { window.__XAU_SIM_BRIDGE__.setState({ balance: num }); } catch (_) {}
    }
  }

  function parseEpochSecSafe(val) {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
    }
    const s = String(val).trim();
    if (!s || s === '-') return null;
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
    }
    const wibMatch = s.match(/^(\d{4}-\d{2}-\d{2})[\sT]+(\d{1,2}:\d{2})/);
    if (wibMatch) {
      const ms = Date.parse(wibMatch[1] + 'T' + wibMatch[2].padStart(5, '0') + ':00+07:00');
      return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
    }
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  }

  function formatWibFromSec(sec) {
    if (!sec || !Number.isFinite(sec)) return '-';
    const d = new Date((sec + 7 * 3600) * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi} WIB`;
  }

  window.__NORMALIZE_XAU_TRADE__ = function (tr, idx) {
    if (!tr || typeof tr !== 'object') return null;

    const entryPxRaw = Number(tr.entryPrice ?? tr.openPrice ?? tr.entry ?? tr.open ?? tr.open_price ?? 0);
    const exitPxRaw = Number(tr.exitPrice ?? tr.closePrice ?? tr.exit ?? tr.close ?? tr.close_price ?? 0);
    const entryPrice = Number.isFinite(entryPxRaw) ? entryPxRaw : 0;
    const exitPrice = Number.isFinite(exitPxRaw) ? exitPxRaw : 0;

    // Tolak transaksi korup/palsu dengan harga entry atau exit <= 0
    if (entryPrice <= 0 || exitPrice <= 0) return null;

    const rawSide = String(tr.type ?? tr.side ?? tr.direction ?? tr.action ?? tr.dir ?? '').toUpperCase();
    if (!rawSide.includes('BUY') && !rawSide.includes('SELL') && rawSide !== 'LONG' && rawSide !== 'SHORT') {
      return null;
    }
    const isSell = rawSide.includes('SELL') || rawSide === 'SHORT';
    const type = isSell ? 'SELL' : 'BUY';

    const lotRaw = Number(tr.lot ?? tr.lots ?? tr.volume ?? tr.size ?? 0.1);
    const lot = Number.isFinite(lotRaw) && lotRaw > 0 ? lotRaw : 0.1;

    const rawEntryTime = tr.entryTime ?? tr.openTime ?? tr.entryTimeStr ?? tr.openTimeStr ?? tr.openedAt ?? tr.openDate ?? tr.time ?? tr.date ?? null;
    const rawExitTime = tr.exitTime ?? tr.closeTime ?? tr.exitTimeStr ?? tr.closeTimeStr ?? tr.closedAt ?? tr.closeDate ?? null;

    const entrySec = parseEpochSecSafe(rawEntryTime);
    const exitSec = parseEpochSecSafe(rawExitTime);

    const entryTime = (typeof rawEntryTime === 'string' && rawEntryTime.includes('WIB'))
      ? rawEntryTime
      : (entrySec ? formatWibFromSec(entrySec) : (rawEntryTime ? String(rawEntryTime) : '-'));

    const exitTime = (typeof rawExitTime === 'string' && rawExitTime.includes('WIB'))
      ? rawExitTime
      : (exitSec ? formatWibFromSec(exitSec) : (rawExitTime ? String(rawExitTime) : '-'));

    let pips = Number(tr.pips ?? tr.netPips ?? tr.pip ?? tr.points);
    if (!Number.isFinite(pips)) {
      const __nInst = String(tr.instrument || tr.pair || (entryPrice > 0 && entryPrice < 50 ? 'EURUSD' : 'XAUUSD')).toUpperCase();
      const __nMult = __nInst.includes('EURUSD') ? 10000 : 10;
      pips = isSell ? (entryPrice - exitPrice) * __nMult : (exitPrice - entryPrice) * __nMult;
    }

    let pnl = Number(tr.pnl ?? tr.profit ?? tr.netPnl ?? tr.netProfit);
    if (!Number.isFinite(pnl)) {
      pnl = pips * lot * 10;
    }

    let bars = (Number.isFinite(Number(tr.barsHeld)) && Number(tr.barsHeld) > 0) ? Number(tr.barsHeld) : Number(tr.bars ?? tr.holdBars ?? tr.durationBars ?? tr.duration);
    if (!Number.isFinite(bars) || bars <= 0) {
      if (entrySec && exitSec && exitSec > entrySec) {
        bars = Math.max(1, Math.round((exitSec - entrySec) / 14400));
      } else {
        bars = 1;
      }
    }

    return {
      ...tr,
      id: (idx ?? 0) + 1,
      type,
      lot,
      entryTime,
      exitTime,
      entrySec: entrySec || 0,
      exitSec: exitSec || 0,
      entryPrice,
      exitPrice,
      pips,
      pnl,
      bars,
      catalyst: tr.catalyst ?? tr.event ?? tr.reason ?? tr.note ?? tr.tag ?? '-'
    };
  };

  window.__SANITIZE_ALL_SESSIONS_NOW__ = function () {
    try {
      const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
      const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
      if (!rawList) return;
      const list = JSON.parse(rawList);
      if (!Array.isArray(list)) return;
      let changed = false;

      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const origArr = Array.isArray(s.closedTrades) ? s.closedTrades : [];
        const cleanArr = origArr.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
        const initBal = Number(s.initialBalance) || 10000;
        const netPnl = cleanArr.reduce((acc, t) => acc + (Number(t.pnl) || 0), 0);
        const expectedBal = cleanArr.length > 0 ? (initBal + netPnl) : initBal;

        if (cleanArr.length !== origArr.length || Math.abs((Number(s.balance) || initBal) - expectedBal) > 0.001) {
          s.closedTrades = cleanArr;
          s.balance = expectedBal;
          changed = true;
        }
      }

      if (changed) {
        localStorage.setItem('xau_replay_isolated_sessions_v1', JSON.stringify(list));
      }

      // Bersihkan juga key legacy localStorage yang menyimpan array trade korup
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k === 'auto_bt_xau_replay_isolated_sessions_v1' || k === 'xau_replay_isolated_sessions_v1') continue;
        if (/trade|journal/i.test(k)) {
          try {
            const parsed = JSON.parse(localStorage.getItem(k) || 'null');
            if (Array.isArray(parsed)) {
              const cleaned = parsed.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
              if (cleaned.length !== parsed.length) {
                localStorage.setItem(k, JSON.stringify(cleaned));
              }
            }
          } catch (_) {}
        }
      }

      // Sinkronkan memori core.js dengan sesi aktif yang bersih
      const activeSes = list.find((s) => s.id === activeId);
      if (activeSes) {
        const cleanActive = Array.isArray(activeSes.closedTrades) ? activeSes.closedTrades : [];
        setCoreClosedTradesArr(cleanActive);
        setCoreBal(activeSes.balance);
      }

      // Perbarui tampilan teks dropdown pilihan sesi agar selalu cocok dengan jumlah trade bersih
      const allSelects = document.querySelectorAll('select');
      for (const sel of allSelects) {
        for (const opt of sel.options) {
          const matchedSes = list.find((s) => s.id === opt.value || (opt.textContent && s.name && opt.textContent.includes(s.name)));
          if (matchedSes && /\(\d+\s*Trade\)/i.test(opt.textContent || '')) {
            const cnt = Array.isArray(matchedSes.closedTrades) ? matchedSes.closedTrades.length : 0;
            const balStr = '$' + (Number(matchedSes.balance) || 10000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            opt.textContent = opt.textContent
              .replace(/\$\d[\d,]*\.\d{2}/, balStr)
              .replace(/\(\d+\s*Trade\)/i, `(${cnt} Trade)`);
          }
        }
      }
    } catch (_) {}
  };

  window.__READ_CORE_MEMORY_TRADES__ = function () {
    const ref = getCoreClosedTradesRef();
    if (Array.isArray(ref) && ref.length > 0) {
      return ref.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
    }
    return [];
  };

  window.__GET_LIVE_SESSION_TRADES__ = function () {
    if (!window.__IS_APPLYING_SESSION__ && !window.__IS_CLEARING_JOURNAL__) {
      const liveMem = window.__READ_CORE_MEMORY_TRADES__();
      if (liveMem.length > 0) {
        try {
          const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
          const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
          if (rawList && activeId) {
            const list = JSON.parse(rawList);
            const idx = list.findIndex((s) => s.id === activeId);
            if (idx !== -1 && (!Array.isArray(list[idx].closedTrades) || list[idx].closedTrades.length !== liveMem.length)) {
              const initBal = Number(list[idx].initialBalance) || 10000;
              const netPnl = liveMem.reduce((a, b) => a + (Number(b.pnl) || 0), 0);
              list[idx].closedTrades = liveMem;
              list[idx].balance = initBal + netPnl;
              localStorage.setItem('xau_replay_isolated_sessions_v1', JSON.stringify(list));
            }
          }
        } catch (_) {}
        return liveMem;
      }
    }

    try {
      const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
      const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
      if (rawList) {
        const list = JSON.parse(rawList);
        const found = list.find((s) => s.id === activeId);
        if (found && Array.isArray(found.closedTrades)) {
          return found.closedTrades.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
        }
      }
    } catch (_) {}

    return [];
  };

  window.__CLEAR_ACTIVE_SESSION_JOURNAL__ = function (skipConfirm) {
    if (!skipConfirm && !window.confirm('Hapus semua transaksi tertutup pada jurnal sesi aktif ini?')) {
      return false;
    }
    window.__IS_CLEARING_JOURNAL__ = true;
    try {
      let initBal = getCoreInitBal();

      // 1. Kosongkan closedTrades di memori core.js
      setCoreClosedTradesArr([]);
      setCoreBal(initBal);

      // 2. Kosongkan closedTrades pada sesi aktif di localStorage
      try {
        const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
        const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
        if (rawList) {
          const list = JSON.parse(rawList);
          const idx = list.findIndex((s) => s.id === activeId);
          if (idx !== -1) {
            initBal = Number(list[idx].initialBalance) || initBal;
            list[idx].closedTrades = [];
            list[idx].balance = initBal;
            localStorage.setItem('xau_replay_isolated_sessions_v1', JSON.stringify(list));
          }
        }
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /journal|closed.?trade|trade.?history/i.test(k) && k !== 'auto_bt_xau_replay_isolated_sessions_v1' && k !== 'xau_replay_isolated_sessions_v1') {
            localStorage.setItem(k, '[]');
          }
        }
      } catch (_) {}

      // 3. Kosongkan IndexedDB vault agar data lama tidak dipulihkan otomatis
      try {
        const __vaultActiveId = localStorage.getItem('xau_replay_active_session_id_v1');
        if (__vaultActiveId) {
          const req = indexedDB.open('xau_immutable_trade_vault_v1', 1);
          req.onupgradeneeded = function (e) {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('trades_archive')) {
              db.createObjectStore('trades_archive', { keyPath: 'uid' });
            }
          };
          req.onsuccess = function (e) {
            try {
              const db = e.target.result;
              db.onversionchange = () => db.close();
              const stores = Array.from(db.objectStoreNames);
              if (!stores.length) { db.close(); return; }
              const tx = db.transaction(stores, 'readwrite');
              stores.forEach((st) => {
                const cursorReq = tx.objectStore(st).openCursor();
                cursorReq.onsuccess = (ev) => {
                  const cursor = ev.target.result;
                  if (!cursor) return;
                  const val = cursor.value;
                  const matchField = val && typeof val === 'object' && val.sessionId === __vaultActiveId;
                  const matchKey = String(cursor.key || '').startsWith(__vaultActiveId + '|');
                  if (matchField || matchKey) cursor.delete();
                  cursor.continue();
                };
              });
              tx.oncomplete = () => db.close();
              tx.onerror = () => db.close();
              tx.onabort = () => db.close();
            } catch (_) {}
          };
        }
      } catch (_) {}

      // 4. Perbarui label dropdown sesi menjadi (0 Trade)
      window.__SANITIZE_ALL_SESSIONS_NOW__();

      // 5. Perbarui tabel jurnal, analitik Myfxbook, 3-News, dan render chart
      if (typeof window.__ENFORCE_JOURNAL_DOM__ === 'function') {
        try { window.__ENFORCE_JOURNAL_DOM__([]); } catch (_) {}
      }
      if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
        try { window.__SYNC_ISOLATED_ANALYTICS__(initBal, []); } catch (_) {}
      }
      if (typeof renderReplayState === 'function') {
        try { renderReplayState(); } catch (_) {}
      }
    } finally {
      setTimeout(() => { window.__IS_CLEARING_JOURNAL__ = false; }, 700);
    }
    return true;
  };

  // Tangkap klik pada tombol Hapus Jurnal (fase capture agar tidak terhalang handler lama)
  document.addEventListener('click', function (ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!btn) return;
    const txt = (btn.textContent || '').trim();
    if (/hapus\s*jurnal/i.test(txt)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      window.__CLEAR_ACTIVE_SESSION_JOURNAL__(false);
    }
  }, true);

  if (typeof renderReplayState === 'function' && !renderReplayState.__patchedLiveSync) {
    const origRenderReplayState = renderReplayState;
    renderReplayState = function () {
      const res = origRenderReplayState.apply(this, arguments);
      if (!window.__IS_APPLYING_SESSION__ && !window.__IS_CLEARING_JOURNAL__) {
        const trades = window.__GET_LIVE_SESSION_TRADES__();
        if (typeof window.__ENFORCE_JOURNAL_DOM__ === 'function') {
          try { window.__ENFORCE_JOURNAL_DOM__(trades); } catch (_) {}
        }
        if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
          try {
            window.__SYNC_ISOLATED_ANALYTICS__(getCoreInitBal(), trades);
          } catch (_) {}
        }
      }
      return res;
    };
    renderReplayState.__patchedLiveSync = true;
  }

  window.__SANITIZE_ALL_SESSIONS_NOW__();
  setTimeout(() => window.__SANITIZE_ALL_SESSIONS_NOW__(), 400);
  setTimeout(() => window.__SANITIZE_ALL_SESSIONS_NOW__(), 1500);
})();


// === CALENDAR 2010-2026 EXPANDER & INVERTED RANGE GUARD ===
(function () {
  function populateYearSelect2010To2026(sel) {
    if (!sel) return;
    const opts = Array.from(sel.options).map((o) => String(o.value).trim());
    const isYearSel = opts.some((v) => /^20(1\d|2\d)$/.test(v));
    if (!isYearSel) return;
    if (opts.includes('2010') && opts.includes('2026') && opts.length >= 17) return;

    const currentVal = sel.value;
    sel.innerHTML = '';
    for (let y = 2010; y <= 2026; y++) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      sel.appendChild(opt);
    }
    if (currentVal && Array.from(sel.options).some((o) => o.value === currentVal)) {
      sel.value = currentVal;
    }
  }

  function applyYearRangeToModal(modal, startY, endY, endDay, previewStr) {
    const selectsNow = Array.from(modal.querySelectorAll('select'));
    selectsNow.forEach(populateYearSelect2010To2026);

    const ySelects = selectsNow.filter((s) => Array.from(s.options).some((o) => o.value === '2010'));
    const mSelects = selectsNow.filter((s) => !ySelects.includes(s));

    if (mSelects.length >= 2) {
      mSelects[0].selectedIndex = 0; // Januari
      mSelects[0].dispatchEvent(new Event('change', { bubbles: true }));
      mSelects[1].selectedIndex = 11; // Desember
      mSelects[1].dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (ySelects.length >= 2) {
      ySelects[0].value = startY;
      ySelects[0].dispatchEvent(new Event('change', { bubbles: true }));
      ySelects[1].value = endY;
      ySelects[1].dispatchEvent(new Event('change', { bubbles: true }));
    }

    setTimeout(() => {
      const dayCells = Array.from(modal.querySelectorAll('button, td, div, span')).filter(
        (el) => el.children.length === 0 && /^(1|16|31)$/.test((el.textContent || '').trim())
      );
      const firstDay1 = dayCells.find((el) => (el.textContent || '').trim() === '1');
      const targetEndCell = [...dayCells].reverse().find((el) => (el.textContent || '').trim() === endDay);
      if (firstDay1) firstDay1.click();
      if (targetEndCell) targetEndCell.click();

      const allLeaves = Array.from(modal.querySelectorAll('*')).filter((el) => el.children.length === 0);
      for (const leaf of allLeaves) {
        if (/^\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}$/.test((leaf.textContent || '').trim())) {
          leaf.textContent = previewStr;
        }
      }
    }, 45);
  }

  function injectFull2010To2026ModalUI() {
    const applyBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === 'Terapkan' && b.offsetParent !== null
    );
    if (!applyBtn) return;

    // Naik ke kontainer modal utama yang memuat tombol Terapkan, tombol 2026, DAN <select> kalender
    let modal = applyBtn.parentElement;
    while (modal && modal !== document.body) {
      const txt = modal.textContent || '';
      if (txt.includes('Terapkan') && txt.includes('2026') && modal.querySelector('select')) {
        break;
      }
      modal = modal.parentElement;
    }
    if (!modal || modal === document.body) return;

    // 1. Perluas kedua dropdown tahun menjadi 2010 s/d 2026
    Array.from(modal.querySelectorAll('select')).forEach(populateYearSelect2010To2026);

    // 2. Perluas deretan tombol preset tahun menjadi 2010 s/d 2026
    const btn2026 = Array.from(modal.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === '2026'
    );
    if (!btn2026 || !btn2026.parentElement) return;

    const presetRow = btn2026.parentElement;
    if (!presetRow.querySelector('[data-year-2010-grid="1"]')) {
      const sampleClass = btn2026.className || '';
      const sampleStyle = btn2026.getAttribute('style') || '';
      const hasSemuaInside = Array.from(presetRow.querySelectorAll('button')).some((b) =>
        /Semua/i.test(b.textContent || '')
      );

      presetRow.style.display = 'flex';
      presetRow.style.flexWrap = 'wrap';
      presetRow.style.gap = '5px';

      let btnsHtml = '';
      for (let y = 2010; y <= 2026; y++) {
        btnsHtml += `<button type="button" class="${sampleClass}" style="${sampleStyle}" data-year-2010-grid="1" data-preset-yr="${y}">${y}</button>`;
      }
      if (hasSemuaInside) {
        btnsHtml += `<button type="button" class="${sampleClass}" style="${sampleStyle}" data-year-2010-grid="1" data-preset-yr="ALL">Semua (2010-2026)</button>`;
      }
      presetRow.innerHTML = btnsHtml;

      presetRow.addEventListener('click', function (ev) {
        const clicked = ev.target && ev.target.closest ? ev.target.closest('button[data-preset-yr]') : null;
        if (!clicked) return;
        const yrTag = clicked.getAttribute('data-preset-yr');
        const isAll = yrTag === 'ALL';
        const startY = isAll ? '2010' : yrTag;
        const endY = isAll ? '2026' : yrTag;
        const endDay = isAll ? '16' : '31';
        const previewStr = isAll ? '01/01/2010 - 16/12/2026' : `01/01/${yrTag} - 31/12/${yrTag}`;

        modal.querySelectorAll('button[data-preset-yr], button[data-semua-2010]').forEach((b) => {
          b.style.background = (b === clicked) ? '#f59e0b' : '';
          b.style.color = (b === clicked) ? '#0f172a' : '';
        });

        applyYearRangeToModal(modal, startY, endY, endDay, previewStr);
      });
    }

    // 3. Jika tombol "Semua (2010-2026)" berada di baris terpisah di bawah presetRow, hubungkan aksinya ke 2010-2026
    const semuaBtn = Array.from(modal.querySelectorAll('button')).find(
      (b) => /Semua\s*\(20(?:10|20)-2026\)/i.test(b.textContent || '') && !b.hasAttribute('data-preset-yr')
    );
    if (semuaBtn && !semuaBtn.hasAttribute('data-semua-2010')) {
      semuaBtn.textContent = 'Semua (2010-2026)';
      semuaBtn.setAttribute('data-semua-2010', '1');
      semuaBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        modal.querySelectorAll('button[data-preset-yr]').forEach((b) => {
          b.style.background = '';
          b.style.color = '';
        });
        semuaBtn.style.background = '#f59e0b';
        semuaBtn.style.color = '#0f172a';
        applyYearRangeToModal(modal, '2010', '2026', '16', '01/01/2010 - 16/12/2026');
      }, true);
    }
  }

  (function observeCalendarInjector() {
    let timer = null;
    let running = false;
    const obs = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; exec(); }, 120);
    });
    function exec() {
      if (running) return;
      running = true;
      try { injectFull2010To2026ModalUI(); } catch (_) {} finally {
        obs.takeRecords();
        running = false;
      }
    }
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
        exec();
      }, { once: true });
    }
    exec();
  })();
})();
