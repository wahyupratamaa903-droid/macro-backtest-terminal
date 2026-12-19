(function () {
  'use strict';

  const FORM_STORAGE_KEY = 'macroBacktestV2.form.v1';

  const TF_MAX_DAYS = {
    M1: 31,
    M5: 120,
    M15: 370,
    M30: 740,
    H1: 1830,
    H2: 1830,
    H4: 6600
  };

  const PERSIST_VALUE_IDS = [
    'pairSelect', 'tfSelect', 'startDate', 'endDate', 'catalystFilter',
    'compareMode', 'initialBias', 'fallbackOnFlat', 'slPips', 'tpPips',
    'beTriggerR', 'beOffsetPips', 'positionPolicy', 'intrabarMode',
    'maxWaitBars', 'maxTradesPerMonth', 'markerMode', 'replaySpeed'
  ];

  const PERSIST_CHECK_IDS = [
    'autoBe', 'cancelOnNextNews', 'monthlyMajorityFilter', 'autoReplay'
  ];

  const SPEED_CONFIG = {
    '1': { step: 1, ms: 550 },
    '3': { step: 1, ms: 180 },
    '8': { step: 2, ms: 120 },
    '20': { step: 5, ms: 80 }
  };

  const state = {
    lastResponse: null,
    candles: [],
    candleTimes: [],
    candleTimeSet: new Set(),
    candleIndexMap: new Map(),
    filteredTrades: [],
    selectedTradeIdx: -1,
    priceLines: [],
    priceChart: null,
    candleSeries: null,
    equityChart: null,
    equitySeries: null,
    isLoading: false,
    isComparing: false,
    runSeq: 0,
    runAbort: null,
    replay: {
      timer: null,
      playing: false,
      isActive: false,
      index: 0,
      lastDrawnIdx: -1,
      lastMarkerKey: '',
      lastActiveKey: '',
      tradesPrepared: [],
      newsPrepared: [],
      lastToastKey: ''
    }
  };

  const $ = (id) => document.getElementById(id);

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayIsoUtc() {
    return new Date().toISOString().slice(0, 10);
  }

  function shiftDaysIso(iso, deltaDays) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
  }

  function daysBetweenIso(startIso, endIso) {
    const s = Date.parse(`${startIso}T00:00:00Z`);
    const e = Date.parse(`${endIso}T00:00:00Z`);
    if (Number.isNaN(s) || Number.isNaN(e)) return 0;
    return Math.ceil((e - s) / 86400000) + 1;
  }

  function fmtWib(sec) {
    if (!sec) return '-';
    const d = new Date((Number(sec) + 7 * 3600) * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }

  function formatTickShort(t, tickMarkType) {
    const s = fmtWib(t);
    if (s === '-') return '';
    if (tickMarkType === 0) return s.slice(0, 4);
    if (tickMarkType === 1) return `${s.slice(5, 7)}/${s.slice(2, 4)}`;
    if (tickMarkType === 2) return `${s.slice(8, 10)}/${s.slice(5, 7)}`;
    return s.slice(11, 16);
  }

  function fmtNum(v, digits = 1) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '-';
    return n.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  function fmtPips(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '-';
    const rounded = Math.round(n * 10) / 10;
    const sign = rounded > 0 ? '+' : '';
    const digits = Number.isInteger(rounded) ? 0 : 1;
    return `${sign}${fmtNum(rounded, digits)}`;
  }

  function fmtPrice(v, dec) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '-';
    return n.toFixed(dec);
  }

  function fmtPf(v) {
    if (v === null || v === undefined) return '-';
    if (v === '∞' || v === Infinity) return '∞';
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : String(v);
  }

  function pnlClass(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n === 0) return '';
    return n > 0 ? 'pos' : 'neg';
  }

  function setStatus(msg, mode = '') {
    const el = $('statusBanner');
    el.className = 'status-banner' + (mode ? ` ${mode}` : '');
    el.innerHTML = msg;
  }

  function saveFormState() {
    try {
      const data = { values: {}, checks: {} };
      PERSIST_VALUE_IDS.forEach((id) => {
        const el = $(id);
        if (el) data.values[id] = el.value;
      });
      PERSIST_CHECK_IDS.forEach((id) => {
        const el = $(id);
        if (el) data.checks[id] = el.checked;
      });
      localStorage.setItem(FORM_STORAGE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function restoreFormState() {
    try {
      const raw = localStorage.getItem(FORM_STORAGE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        if (data.values && typeof data.values === 'object') {
          PERSIST_VALUE_IDS.forEach((id) => {
            const el = $(id);
            const val = data.values[id];
            if (!el || val === undefined || val === null || val === '') return;
            if (el.tagName === 'SELECT') {
              const ok = Array.from(el.options).some((o) => o.value === String(val));
              if (ok) el.value = String(val);
            } else {
              el.value = String(val);
            }
          });
        }
        if (data.checks && typeof data.checks === 'object') {
          PERSIST_CHECK_IDS.forEach((id) => {
            const el = $(id);
            if (el && typeof data.checks[id] === 'boolean') {
              el.checked = data.checks[id];
            }
          });
        }
        return true;
      }
    } catch (_) {}
    return false;
  }

  function updateTfLimitHint(clampDates = false) {
    const tf = $('tfSelect').value;
    const maxDays = TF_MAX_DAYS[tf] || 6600;
    const endEl = $('endDate');
    const startEl = $('startDate');
    if (!endEl.value) endEl.value = todayIsoUtc();
    if (!startEl.value) startEl.value = shiftDaysIso(endEl.value, -Math.min(maxDays - 2, 365));

    if (clampDates) {
      const span = daysBetweenIso(startEl.value, endEl.value);
      if (span > maxDays) {
        startEl.value = shiftDaysIso(endEl.value, -(maxDays - 2));
      }
    }
    const span = daysBetweenIso(startEl.value, endEl.value);
    const over = span > maxDays;
    $('tfLimitHint').textContent = `Rentang: ${span} hari / maks ${maxDays} hari (${tf})${over ? ' — MELEBIHI BATAS!' : ''}`;
    $('tfLimitHint').style.color = over ? '#fca5a5' : '#94a3b8';
  }

  function readParams({ includeCandles = true, overrides = {} } = {}) {
    const base = {
      instrument: $('pairSelect').value,
      timeframe: $('tfSelect').value,
      startDate: $('startDate').value,
      endDate: $('endDate').value,
      compareMode: $('compareMode').value,
      initialBias: $('initialBias').value,
      fallbackOnFlat: $('fallbackOnFlat').value,
      catalystFilter: $('catalystFilter').value,
      positionPolicy: $('positionPolicy').value,
      intrabarMode: $('intrabarMode').value,
      slPips: $('slPips').value,
      tpPips: $('tpPips').value,
      beTriggerR: $('beTriggerR').value,
      beOffsetPips: $('beOffsetPips').value,
      maxWaitBars: $('maxWaitBars').value,
      maxTradesPerMonth: $('maxTradesPerMonth').value,
      autoBe: $('autoBe').checked ? '1' : '0',
      cancelOnNextNews: $('cancelOnNextNews').checked ? '1' : '0',
      monthlyMajorityFilter: $('monthlyMajorityFilter').checked ? '1' : '0',
      includeCandles: includeCandles ? '1' : '0',
      candlesFormat: 'tuples'
    };
    return Object.assign(base, overrides);
  }

  function buildUrl(params) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') {
        qs.set(k, String(v));
      }
    });
    return `/api/strategy-v2?${qs.toString()}`;
  }

  function normalizeCandles(rawArr, format) {
    if (!Array.isArray(rawArr) || !rawArr.length) return [];
    const byTime = new Map();
    for (let i = 0; i < rawArr.length; i++) {
      const r = rawArr[i];
      let time, open, high, low, close;
      if (format === 'tuples' || Array.isArray(r)) {
        time = Number(r[0]);
        open = Number(r[1]);
        high = Number(r[2]);
        low = Number(r[3]);
        close = Number(r[4]);
      } else {
        time = Number(r.time);
        open = Number(r.open);
        high = Number(r.high);
        low = Number(r.low);
        close = Number(r.close);
      }
      if (![time, open, high, low, close].every(Number.isFinite)) continue;
      byTime.set(time, { time, open, high, low, close });
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  function snapToCandleTime(targetSec) {
    if (!targetSec || !state.candleTimes.length) return null;
    if (state.candleTimeSet.has(targetSec)) return targetSec;
    const arr = state.candleTimes;
    let lo = 0;
    let hi = arr.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= targetSec) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best >= 0 ? arr[best] : arr[0];
  }

  function initCharts() {
    if (!window.LightweightCharts) {
      setStatus('Library Lightweight Charts gagal dimuat. Cek koneksi internet.', 'error');
      return;
    }

    const commonLayout = {
      layout: {
        background: { type: 'solid', color: '#090f1d' },
        textColor: '#cbd5e1',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11
      },
      grid: {
        vertLines: { color: 'rgba(30, 45, 74, 0.55)' },
        horzLines: { color: 'rgba(30, 45, 74, 0.55)' }
      },
      crosshair: { mode: 0 },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#1e2d4a',
        tickMarkFormatter: formatTickShort
      },
      localization: {
        timeFormatter: (t) => `${fmtWib(t)} WIB`
      },
      rightPriceScale: { borderColor: '#1e2d4a' }
    };

    const pBox = $('priceChart');
    state.priceChart = window.LightweightCharts.createChart(pBox, {
      ...commonLayout,
      width: pBox.clientWidth || 600,
      height: pBox.clientHeight || 360
    });
    state.candleSeries = state.priceChart.addCandlestickSeries({
      upColor: '#22c55e',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#22c55e',
      wickDownColor: '#ef4444'
    });

    const eBox = $('equityChart');
    state.equityChart = window.LightweightCharts.createChart(eBox, {
      ...commonLayout,
      width: eBox.clientWidth || 400,
      height: eBox.clientHeight || 360
    });
    state.equitySeries = state.equityChart.addAreaSeries({
      lineColor: '#38bdf8',
      topColor: 'rgba(56, 189, 248, 0.28)',
      bottomColor: 'rgba(56, 189, 248, 0.02)',
      lineWidth: 2
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (state.priceChart && pBox.clientWidth > 0) {
          state.priceChart.applyOptions({ width: pBox.clientWidth, height: pBox.clientHeight });
        }
        if (state.equityChart && eBox.clientWidth > 0) {
          state.equityChart.applyOptions({ width: eBox.clientWidth, height: eBox.clientHeight });
        }
      });
      ro.observe(pBox);
      ro.observe(eBox);
    }
  }

  function clearPriceLines() {
    if (!state.candleSeries) return;
    state.priceLines.forEach((pl) => {
      try { state.candleSeries.removePriceLine(pl); } catch (_) {}
    });
    state.priceLines = [];
  }

  function prepareReplayTrades(trades) {
    return (trades || [])
      .filter((tr) => tr.tradeStatus === 'EXECUTED')
      .map((tr) => ({
        tr,
        entryTime: snapToCandleTime(tr.entryCandleTimeSec),
        exitTime: tr.exitTimeSec ? snapToCandleTime(tr.exitTimeSec) : null,
        beTime: tr.beTimeSec ? snapToCandleTime(tr.beTimeSec) : null
      }))
      .filter((x) => x.entryTime)
      .sort((a, b) => a.entryTime - b.entryTime);
  }

  function buildMarkersForCutoff(maxTimeSec = Infinity) {
    const mode = $('markerMode') ? $('markerMode').value : 'icons';
    if (mode === 'off') return { markers: [], key: 'off' };
    const isFull = mode === 'full';
    const markers = [];
    let entries = 0;
    let exits = 0;

    for (let i = 0; i < state.replay.tradesPrepared.length; i++) {
      const { tr, entryTime, exitTime } = state.replay.tradesPrepared[i];
      if (entryTime <= maxTimeSec) {
        const isBuy = tr.effectiveBias === 'BUY';
        markers.push({
          time: entryTime,
          position: isBuy ? 'belowBar' : 'aboveBar',
          color: isBuy ? '#22c55e' : '#ef4444',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          text: isFull ? `${tr.code} ${isBuy ? 'B' : 'S'}` : ''
        });
        entries++;
      }
      if (exitTime && exitTime <= maxTimeSec && ['WIN', 'BE', 'LOSS'].includes(tr.outcome)) {
        markers.push({
          time: exitTime,
          position: tr.effectiveBias === 'BUY' ? 'aboveBar' : 'belowBar',
          color: tr.outcome === 'WIN' ? '#4ade80' : (tr.outcome === 'BE' ? '#fbbf24' : '#f87171'),
          shape: 'circle',
          text: isFull ? tr.outcome : ''
        });
        exits++;
      }
    }
    markers.sort((a, b) => a.time - b.time);
    return { markers, key: `${mode}|${entries}|${exits}` };
  }

  function getActiveBarSec() {
    const map = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400 };
    const tfEl = $('timeframe');
    const code = tfEl ? String(tfEl.value || '').toUpperCase() : '';
    if (map[code]) return map[code];
    let minDiff = Infinity;
    const arr = state.candles || [];
    for (let i = 1; i < Math.min(arr.length, 40); i++) {
      const d = arr[i].time - arr[i - 1].time;
      if (d > 0 && d < minDiff) minDiff = d;
    }
    return Number.isFinite(minDiff) ? minDiff : 14400;
  }

  function fmtBarRangeWib(openSec) {
    const openTxt = fmtWib(openSec);
    const closeTxt = fmtWib(openSec + getActiveBarSec());
    if (/^\d{4}-\d{2}-\d{2} /.test(openTxt) && openTxt.slice(0, 10) === closeTxt.slice(0, 10)) {
      return openTxt + '→' + closeTxt.slice(11) + ' WIB';
    }
    return openTxt + '→' + closeTxt + ' WIB';
  }

  function prepareReplayNews(trades) {
    return (trades || [])
      .map((tr) => {
        const newsTime = snapToCandleTime(tr.newsCandleTimeSec || tr.entryCandleTimeSec);
        if (!newsTime) return null;
        return {
          tr,
          newsTime,
          newsIdx: state.candleIndexMap.get(newsTime) ?? -1
        };
      })
      .filter((x) => x && x.newsIdx >= 0)
      .sort((a, b) => a.newsIdx - b.newsIdx);
  }

  function updateReplayNewsToast(curIdx) {
    const el = $('replayNewsToast');
    if (!el) return;
    const list = state.replay.newsPrepared || [];
    let matched = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      if (item.newsIdx <= curIdx && curIdx - item.newsIdx <= 12) {
        matched = item;
        break;
      }
    }
    if (!matched) {
      if (state.replay.lastToastKey !== 'NONE') {
        state.replay.lastToastKey = 'NONE';
        el.hidden = true;
      }
      return;
    }
    const { tr, newsIdx } = matched;
    const barsAgo = curIdx - newsIdx;
    const isNow = barsAgo === 0;
    const key = tr.dateISO + '|' + tr.timeWIB + '|' + tr.code + '|' + barsAgo;
    if (key === state.replay.lastToastKey) return;
    state.replay.lastToastKey = key;

    const bias = String(tr.effectiveBias || '').toUpperCase();
    const cls = bias === 'BUY' ? 'buy' : (bias === 'SELL' ? 'sell' : 'neutral');
    const statusTxt = tr.tradeStatus === 'EXECUTED' ? (bias || 'EXEC') : String(tr.tradeStatus || 'INFO');
    const timingTxt = isNow ? 'BARU RILIS DI CANDLE INI' : (barsAgo + ' bar lalu');

    el.className = 'news-toast ' + cls;
    el.innerHTML =
      '<div class="nt-head">' +
        '<span>🔔 ' + esc(tr.code) + ' — ' + esc(tr.event || tr.code) + '</span>' +
        '<span class="nt-badge">' + esc(statusTxt) + ' • ' + esc(timingTxt) + '</span>' +
      '</div>' +
      '<div class="nt-data">' +
        '<span>📅 ' + esc(tr.dateISO) + ' ' + esc(tr.timeWIB) + ' WIB</span>' +
        '<span>Actual: <b>' + esc(tr.actual ?? '-') + '</b></span>' +
        '<span>Forecast: <b>' + esc(tr.forecast ?? '-') + '</b></span>' +
        '<span>Previous: <b>' + esc(tr.previous ?? '-') + '</b></span>' +
      '</div>';
    el.hidden = false;
  }

  function stopReplay() {
    if (state.replay.timer) {
      clearTimeout(state.replay.timer);
      state.replay.timer = null;
    }
    state.replay.playing = false;
    const btn = $('replayPlayBtn');
    if (btn) btn.textContent = '▶ Putar';
  }

  function drawActiveTradeLines(curTime, dec) {
    const actives = [];
    for (let i = 0; i < state.replay.tradesPrepared.length; i++) {
      const item = state.replay.tradesPrepared[i];
      if (item.entryTime <= curTime && (!item.exitTime || item.exitTime > curTime)) {
        actives.push(item);
      }
    }
    const key = actives.length
      ? actives.map((a) => `${a.entryTime}|${a.beTime && curTime >= a.beTime ? 1 : 0}`).join(',')
      : 'NONE';
    if (key === state.replay.lastActiveKey) return actives;
    state.replay.lastActiveKey = key;
    clearPriceLines();
    if (!actives.length || !state.candleSeries) return actives;
    for (const active of actives) {
      const tr = active.tr;
      const isBe = active.beTime && curTime >= active.beTime;
      const tag = tr.code || 'NEWS';
      if (Number.isFinite(Number(tr.entryPrice))) {
        state.priceLines.push(state.candleSeries.createPriceLine({
          price: Number(tr.entryPrice),
          color: '#38bdf8',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `${tag} ${tr.effectiveBias}`
        }));
      }
      const slVal = isBe ? Number(tr.slPrice ?? tr.entryPrice) : Number(tr.origSlPrice ?? tr.slPrice);
      if (Number.isFinite(slVal)) {
        state.priceLines.push(state.candleSeries.createPriceLine({
          price: slVal,
          color: isBe ? '#f59e0b' : '#ef4444',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: isBe ? `${tag} SL (BE)` : `${tag} SL`
        }));
      }
      if (Number.isFinite(Number(tr.tpPrice))) {
        state.priceLines.push(state.candleSeries.createPriceLine({
          price: Number(tr.tpPrice),
          color: '#22c55e',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `${tag} TP`
        }));
      }
    }
    return actives;
  }

  function renderReplayAt(idx, { follow = true } = {}) {
    if (!state.candleSeries || !state.candles.length) return;
    const clamped = Math.max(0, Math.min(state.candles.length - 1, idx));
    state.replay.index = clamped;
    state.replay.isActive = true;

    if (state.replay.lastDrawnIdx < 0 || clamped < state.replay.lastDrawnIdx || clamped - state.replay.lastDrawnIdx > 25) {
      state.candleSeries.setData(state.candles.slice(0, clamped + 1));
    } else {
      for (let k = state.replay.lastDrawnIdx + 1; k <= clamped; k++) {
        state.candleSeries.update(state.candles[k]);
      }
    }
    state.replay.lastDrawnIdx = clamped;

    const curBar = state.candles[clamped];
    const curTime = curBar.time;
    const dec = state.lastResponse?.summary?.decimals ?? 2;

    const { markers, key } = buildMarkersForCutoff(curTime);
    if (key !== state.replay.lastMarkerKey) {
      state.candleSeries.setMarkers(markers);
      state.replay.lastMarkerKey = key;
    }

    const actives = drawActiveTradeLines(curTime, dec);
    updateReplayNewsToast(clamped);

    let wins = 0;
    let be = 0;
    let losses = 0;
    let net = 0;
    for (let i = 0; i < state.replay.tradesPrepared.length; i++) {
      const { tr, exitTime } = state.replay.tradesPrepared[i];
      if (exitTime && exitTime <= curTime && ['WIN', 'BE', 'LOSS'].includes(tr.outcome)) {
        if (tr.outcome === 'WIN') wins++;
        else if (tr.outcome === 'BE') be++;
        else losses++;
        net += Number(tr.pipsResult || 0);
      }
    }

    const slider = $('replaySlider');
    if (slider) {
      slider.max = String(Math.max(0, state.candles.length - 1));
      slider.value = String(clamped);
    }

    const activeTxt = actives.length
      ? (actives.length === 1
          ? ` | Posisi: ${actives[0].tr.code} ${actives[0].tr.effectiveBias} @ ${fmtPrice(actives[0].tr.entryPrice, dec)}`
          : ` | ${actives.length} Posisi: ` + actives.map((a) => `${a.tr.code} ${a.tr.effectiveBias} @ ${fmtPrice(a.tr.entryPrice, dec)}`).join(', '))
      : '';
    $('replayStatus').textContent =
      `Bar ${clamped + 1}/${state.candles.length} • ${fmtBarRangeWib(curTime)} • ${fmtPrice(curBar.close, dec)} • ${wins}W/${be}B/${losses}L (${fmtPips(net)} pips)${activeTxt}`;

    if (follow && state.priceChart) {
      try {
        state.priceChart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, clamped - 55),
          to: clamped + 12
        });
        state.priceChart.priceScale('right').applyOptions({ autoScale: true });
      } catch (_) {}
    }
  }

  function scheduleNextReplayTick() {
    if (!state.replay.playing) return;
    const speedKey = $('replaySpeed')?.value || '3';
    const cfg = SPEED_CONFIG[speedKey] || SPEED_CONFIG['3'];
    state.replay.timer = setTimeout(() => {
      if (!state.replay.playing) return;
      if (state.replay.index >= state.candles.length - 1) {
        stopReplay();
        $('replayStatus').textContent += ' • SELESAI';
        return;
      }
      renderReplayAt(state.replay.index + cfg.step, { follow: true });
      scheduleNextReplayTick();
    }, cfg.ms);
  }

  function startReplay(fromIdx = null) {
    if (!state.candles.length) {
      $('replayStatus').textContent = 'Belum ada candle untuk diputar.';
      return;
    }
    stopReplay();
    const startIdx = fromIdx !== null
      ? fromIdx
      : (state.replay.isActive && state.replay.index < state.candles.length - 1
          ? state.replay.index
          : getFirstReplayStartIdx());
    state.replay.lastDrawnIdx = -1;
    state.replay.lastMarkerKey = '';
    state.replay.lastActiveKey = '';
    renderReplayAt(startIdx, { follow: true });
    state.replay.playing = true;
    $('replayPlayBtn').textContent = '⏸ Jeda';
    scheduleNextReplayTick();
  }

  function getFirstReplayStartIdx() {
    if (state.replay.newsPrepared.length) {
      return Math.max(0, state.replay.newsPrepared[0].newsIdx - 5);
    }
    if (!state.replay.tradesPrepared.length) return 0;
    const firstTime = state.replay.tradesPrepared[0].entryTime;
    const idx = state.candleIndexMap.get(firstTime);
    if (idx === undefined) return 0;
    return Math.max(0, idx - 5);
  }

  function jumpToNextNewsReplay() {
    if (!state.candles.length || !state.replay.newsPrepared.length) return;
    const curIdx = state.replay.isActive ? state.replay.index : -1;
    const nextItem = state.replay.newsPrepared.find((x) => x.newsIdx > curIdx)
      || state.replay.newsPrepared[0];
    state.replay.lastDrawnIdx = -1;
    state.replay.lastMarkerKey = '';
    state.replay.lastActiveKey = '';
    state.replay.lastToastKey = '';
    renderReplayAt(nextItem.newsIdx, { follow: true });
  }

  function showFullChart() {
    stopReplay();
    state.replay.isActive = false;
    state.replay.lastDrawnIdx = state.candles.length - 1;
    state.replay.lastMarkerKey = '';
    state.replay.lastActiveKey = '';
    state.replay.lastToastKey = 'NONE';
    if ($('replayNewsToast')) $('replayNewsToast').hidden = true;
    clearPriceLines();
    if (!state.candleSeries || !state.priceChart) return;
    state.candleSeries.setData(state.candles);
    const { markers, key } = buildMarkersForCutoff(Infinity);
    state.candleSeries.setMarkers(markers);
    state.replay.lastMarkerKey = key;
    state.priceChart.timeScale().fitContent();
    const slider = $('replaySlider');
    if (slider) {
      slider.max = String(Math.max(0, state.candles.length - 1));
      slider.value = slider.max;
    }
    const s = state.lastResponse?.summary;
    $('replayStatus').textContent = state.candles.length
      ? `Tampilan penuh: ${state.candles.length} bar${s ? ` • ${s.wins}W/${s.beCount}B/${s.losses}L (${fmtPips(s.netPips)} pips)` : ''}`
      : 'Belum ada data candle.';
  }

  function renderSummary(s) {
    const nonLoss = s.closedTrades ? fmtNum(s.nonLossRate, 1) + '%' : '-';
    const items = [
      {
        label: 'Executed Trades',
        val: `${s.executedTrades}`,
        sub: `Closed ${s.closedTrades} | Open ${s.openTrades}`
      },
      {
        label: 'W / BE / L',
        val: `${s.wins} / ${s.beCount} / ${s.losses}`,
        sub: `Skip ${s.skippedSignals} | Pend ${s.pendingSignals}`
      },
      {
        label: 'Win Rate',
        val: `${fmtNum(s.winRate, 1)}%`,
        sub: `Excl BE: ${fmtNum(s.winRateExclBe, 1)}%`,
        cls: s.winRate >= 40 ? 'pos' : ''
      },
      {
        label: 'Non-Loss Rate',
        val: nonLoss,
        sub: 'WIN + BE / Closed',
        cls: 'neu'
      },
      {
        label: 'Net Pips',
        val: fmtPips(s.netPips),
        sub: `Exp: ${fmtPips(s.expectancyPips)}/tr`,
        cls: pnlClass(s.netPips)
      },
      {
        label: 'Profit Factor',
        val: fmtPf(s.profitFactor),
        sub: `+${fmtNum(s.grossProfitPips, 0)} / -${fmtNum(s.grossLossPips, 0)}`,
        cls: Number(s.profitFactor) >= 1.1 ? 'pos' : (Number(s.profitFactor) < 1 ? 'neg' : '')
      },
      {
        label: 'Max Drawdown',
        val: `${fmtNum(s.maxDrawdownPips, 0)}`,
        sub: `Avg +${fmtNum(s.avgWinPips, 0)} / -${fmtNum(Math.abs(s.avgLossPips), 0)}`,
        cls: s.maxDrawdownPips > 0 ? 'neg' : ''
      },
      {
        label: 'Unrealized',
        val: fmtPips(s.unrealizedPips),
        sub: `${s.instrument} ${s.timeframe}`,
        cls: pnlClass(s.unrealizedPips)
      }
    ];

    $('kpiGrid').innerHTML = items.map((it) => `
      <div class="kpi">
        <div class="k-label">${esc(it.label)}</div>
        <div class="k-val ${it.cls || ''}">${esc(it.val)}</div>
        <div class="k-sub">${esc(it.sub)}</div>
      </div>
    `).join('');
  }

  function renderEquityChart(trades) {
    if (!state.equitySeries || !state.equityChart) return;
    const closed = (trades || [])
      .filter((t) => t.tradeStatus === 'EXECUTED' && ['WIN', 'BE', 'LOSS'].includes(t.outcome) && Number.isFinite(Number(t.exitTimeSec)))
      .sort((a, b) => Number(a.exitTimeSec) - Number(b.exitTimeSec));

    const eqMap = new Map();
    if (state.candles.length) {
      eqMap.set(state.candles[0].time, 0);
    }
    let cum = 0;
    for (const tr of closed) {
      cum = Math.round((cum + Number(tr.pipsResult || 0)) * 10) / 10;
      const t = snapToCandleTime(tr.exitTimeSec) || Number(tr.exitTimeSec);
      eqMap.set(t, cum);
    }
    const eqPoints = Array.from(eqMap.entries())
      .map(([time, value]) => ({ time, value }))
      .sort((a, b) => a.time - b.time);

    state.equitySeries.setData(eqPoints);
    state.equityChart.timeScale().fitContent();
  }

  function renderYearlyTable(rows) {
    const body = $('yearlyBody');
    if (!Array.isArray(rows) || !rows.length) {
      body.innerHTML = '<tr><td class="empty-cell" colspan="12">Belum ada data tahunan.</td></tr>';
      return;
    }
    body.innerHTML = rows.map((r) => `
      <tr>
        <td><b>${esc(r.year)}</b></td>
        <td class="ctr">${r.closedTrades}${r.openTrades ? ` <span style="color:#38bdf8;">(+${r.openTrades})</span>` : ''}</td>
        <td class="ctr">${r.wins} / ${r.beCount} / ${r.losses}</td>
        <td class="ctr">${fmtNum(r.winRate, 1)}%</td>
        <td class="ctr">${fmtNum(r.winRateExclBe, 1)}%</td>
        <td class="ctr neu">${fmtNum(r.nonLossRate, 1)}%</td>
        <td class="num ${pnlClass(r.netPips)}"><b>${fmtPips(r.netPips)}</b></td>
        <td class="num ${pnlClass(r.expectancyPips)}">${fmtPips(r.expectancyPips)}</td>
        <td class="ctr">${fmtPf(r.profitFactor)}</td>
        <td class="num pos">${fmtNum(r.grossProfitPips, 0)}</td>
        <td class="num neg">${fmtNum(r.grossLossPips, 0)}</td>
        <td class="num neg">${fmtNum(r.maxDrawdownPips, 0)}</td>
      </tr>
    `).join('');
  }

  function renderCatalystTable(rows) {
    const body = $('catalystBody');
    if (!Array.isArray(rows) || !rows.length) {
      body.innerHTML = '<tr><td class="empty-cell" colspan="12">Belum ada data per katalis.</td></tr>';
      return;
    }

    body.innerHTML = rows.map((r) => `
      <tr>
        <td><b>${esc(r.code)}</b></td>
        <td class="ctr">${r.closedTrades}${r.openTrades ? ` <span style="color:#38bdf8;">(+${r.openTrades})</span>` : ''}</td>
        <td class="ctr">${r.wins} / ${r.beCount} / ${r.losses}</td>
        <td class="ctr">${fmtNum(r.winRate, 1)}%</td>
        <td class="ctr">${fmtNum(r.winRateExclBe, 1)}%</td>
        <td class="ctr neu">${fmtNum(r.nonLossRate, 1)}%</td>
        <td class="num ${pnlClass(r.netPips)}"><b>${fmtPips(r.netPips)}</b></td>
        <td class="num ${pnlClass(r.expectancyPips)}">${fmtPips(r.expectancyPips)}</td>
        <td class="ctr">${fmtPf(r.profitFactor)}</td>
        <td class="num pos">${fmtNum(r.grossProfitPips, 0)}</td>
        <td class="num neg">${fmtNum(r.grossLossPips, 0)}</td>
        <td class="num neg">${fmtNum(r.maxDrawdownPips, 0)}</td>
      </tr>
    `).join('');
  }

  function outcomePill(tr) {
    if (tr.tradeStatus !== 'EXECUTED') {
      return `<span class="pill pill-skip">${esc(tr.tradeStatus)}</span>`;
    }
    if (tr.outcome === 'WIN') return '<span class="pill pill-win">WIN</span>';
    if (tr.outcome === 'BE') return '<span class="pill pill-be">BE</span>';
    if (tr.outcome === 'LOSS') return '<span class="pill pill-loss">LOSS</span>';
    return `<span class="pill pill-open">${esc(tr.outcome || 'OPEN')}</span>`;
  }

  function applyTradeFilters() {
    const resp = state.lastResponse;
    if (!resp) {
      state.filteredTrades = [];
      $('tradesBody').innerHTML = '<tr><td class="empty-cell" colspan="13">Jalankan backtest untuk menampilkan daftar transaksi.</td></tr>';
      return;
    }

    const fOut = $('filterOutcome').value;
    const fCat = $('filterCat').value;
    const q = $('filterSearch').value.trim().toLowerCase();

    const list = (resp.trades || []).filter((tr) => {
      if (fCat !== 'ALL' && tr.code !== fCat) return false;
      if (fOut === 'EXECUTED' && tr.tradeStatus !== 'EXECUTED') return false;
      if (fOut === 'SKIPPED_OR_PENDING' && tr.tradeStatus === 'EXECUTED') return false;
      if (['WIN', 'BE', 'LOSS', 'OPEN'].includes(fOut)) {
        if (tr.tradeStatus !== 'EXECUTED' || tr.outcome !== fOut) return false;
      }
      if (q) {
        const hay = `${tr.dateISO} ${tr.code} ${tr.event} ${tr.effectiveBias} ${tr.outcome} ${tr.tradeStatus} ${tr.ruleApplied}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    state.filteredTrades = list;
    $('tradesCountHint').textContent = `${list.length} dari ${(resp.trades || []).length} sinyal`;

    const dec = resp.summary?.decimals ?? 2;
    const body = $('tradesBody');
    if (!list.length) {
      body.innerHTML = '<tr><td class="empty-cell" colspan="13">Tidak ada baris yang cocok dengan filter.</td></tr>';
      return;
    }

    body.innerHTML = list.map((tr, idx) => {
      const biasPill = tr.effectiveBias === 'BUY'
        ? '<span class="pill pill-buy">BUY</span>'
        : (tr.effectiveBias === 'SELL' ? '<span class="pill pill-sell">SELL</span>' : esc(tr.effectiveBias || '-'));
      const pnlVal = tr.outcome === 'OPEN' ? tr.floatingPips : tr.pipsResult;
      const sel = idx === state.selectedTradeIdx ? 'selected-row' : '';
      return `
        <tr class="clickable ${sel}" data-idx="${idx}">
          <td>${esc(tr.dateISO)} ${esc(tr.timeWIB)}</td>
          <td class="ctr"><b>${esc(tr.code)}</b></td>
          <td>${esc(tr.actual ?? '-')} / ${esc(tr.previous ?? '-')} <span style="color:#64748b;">(fc:${esc(tr.forecast ?? '-')})</span></td>
          <td class="ctr">${biasPill}</td>
          <td>${esc(tr.entryWIB || '-')}</td>
          <td class="num">${fmtPrice(tr.entryPrice, dec)}</td>
          <td class="num">${fmtPrice(tr.origSlPrice ?? tr.slPrice, dec)}</td>
          <td class="num">${fmtPrice(tr.tpPrice, dec)}</td>
          <td>${esc(tr.exitWIB || '-')}</td>
          <td class="num">${tr.exitPrice != null ? fmtPrice(tr.exitPrice, dec) : '-'}</td>
          <td class="ctr">${outcomePill(tr)}</td>
          <td class="num ${pnlClass(pnlVal)}"><b>${tr.tradeStatus === 'EXECUTED' ? fmtPips(pnlVal) : '-'}</b></td>
          <td>${esc(tr.ruleApplied || '-')}</td>
        </tr>
      `;
    }).join('');
  }

  function focusTradeOnChart(idx) {
    const tr = state.filteredTrades[idx];
    const resp = state.lastResponse;
    if (!tr || !resp || !state.priceChart || !state.candleSeries) return;

    // Pastikan seluruh candle tampil dan replay dijeda saat fokus ke baris transaksi
    showFullChart();

    state.selectedTradeIdx = idx;
    document.querySelectorAll('#tradesBody tr.selected-row').forEach((el) => el.classList.remove('selected-row'));
    const rowEl = document.querySelector(`#tradesBody tr[data-idx="${idx}"]`);
    if (rowEl) rowEl.classList.add('selected-row');

    const dec = resp.summary?.decimals ?? 2;
    clearPriceLines();

    if (tr.tradeStatus === 'EXECUTED' && Number.isFinite(Number(tr.entryPrice))) {
      state.priceLines.push(
        state.candleSeries.createPriceLine({
          price: Number(tr.entryPrice),
          color: '#38bdf8',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `${tr.code || 'NEWS'} ${tr.effectiveBias}`
        })
      );
      if (Number.isFinite(Number(tr.slPrice))) {
        state.priceLines.push(
          state.candleSeries.createPriceLine({
            price: Number(tr.slPrice),
            color: tr.beTriggered ? '#f59e0b' : '#ef4444',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: tr.beTriggered ? `${tr.code || 'NEWS'} SL (BE)` : `${tr.code || 'NEWS'} SL`
          })
        );
      }
      if (Number.isFinite(Number(tr.tpPrice))) {
        state.priceLines.push(
          state.candleSeries.createPriceLine({
            price: Number(tr.tpPrice),
            color: '#22c55e',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: `${tr.code || 'NEWS'} TP`
          })
        );
      }
    }

    const focusStart = snapToCandleTime(tr.newsCandleTimeSec || tr.entryCandleTimeSec);
    const focusEnd = snapToCandleTime(tr.exitTimeSec || tr.entryCandleTimeSec || tr.newsCandleTimeSec);
    if (focusStart && state.candleTimes.length) {
      const i0 = Math.max(0, state.candleTimes.indexOf(focusStart) - 18);
      const i1 = Math.min(state.candleTimes.length - 1, Math.max(i0 + 30, (focusEnd ? state.candleTimes.indexOf(focusEnd) : i0) + 18));
      try {
        state.priceChart.timeScale().setVisibleRange({
          from: state.candleTimes[i0],
          to: state.candleTimes[i1]
        });
      } catch (_) {}
    }

    const pnlText = tr.tradeStatus === 'EXECUTED'
      ? `| Hasil: ${tr.outcome} (${fmtPips(tr.outcome === 'OPEN' ? tr.floatingPips : tr.pipsResult)} pips) | Tunggu: ${tr.barsWaited ?? '-'} bar | Durasi: ${tr.durationBars ?? '-'} bar | BE: ${tr.beWIB || '-'}`
      : `| Status: ${tr.tradeStatus} | Rule: ${tr.ruleApplied || '-'}`;
    $('selectedTradeInfo').textContent =
      `[${tr.dateISO} ${tr.timeWIB}] ${tr.code} ${tr.effectiveBias || '-'} | Entry ${fmtPrice(tr.entryPrice, dec)} (${tr.entryWIB || '-'}) | Exit ${tr.exitPrice != null ? fmtPrice(tr.exitPrice, dec) : '-'} ${pnlText}`;
  }

  function cancelActiveRun(reasonMsg = '') {
    state.runSeq++;
    if (state.runAbort) {
      try { state.runAbort.abort(); } catch (_) {}
      state.runAbort = null;
    }
    state.isLoading = false;
    $('runBtn').disabled = false;
    $('compareBtn').disabled = state.isComparing;
    if (reasonMsg) setStatus(reasonMsg, 'warn');
  }

  async function runBacktest() {
    stopReplay();
    saveFormState();
    updateTfLimitHint(false);

    const tf = $('tfSelect').value;
    const maxDays = TF_MAX_DAYS[tf] || 6600;
    const span = daysBetweenIso($('startDate').value, $('endDate').value);
    if (span <= 0) {
      cancelActiveRun();
      setStatus('Tanggal mulai harus lebih awal dari tanggal selesai.', 'error');
      return;
    }
    if (span > maxDays) {
      cancelActiveRun();
      setStatus(`Rentang ${span} hari melebihi batas ${maxDays} hari untuk ${tf}. Klik salah satu preset atau persempit tanggal.`, 'error');
      return;
    }

    cancelActiveRun();
    const seq = state.runSeq;
    const ctrl = new AbortController();
    state.runAbort = ctrl;
    state.isLoading = true;
    $('compareBtn').disabled = true;
    setStatus(`Memuat ${esc($('pairSelect').value)} ${esc(tf)} (${esc($('startDate').value)} s.d. ${esc($('endDate').value)}) dari /api/strategy-v2 ...`, 'loading');

    const t0 = performance.now();
    try {
      const url = buildUrl(readParams({ includeCandles: true }));
      const resp = await fetch(url, { signal: ctrl.signal });
      if (seq !== state.runSeq) return;
      const data = await resp.json();
      if (seq !== state.runSeq) return;
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }

      const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
      state.lastResponse = data;
      state.selectedTradeIdx = -1;
      state.candles = normalizeCandles(data.chartCandles, data.candlesFormat);
      state.candleTimes = state.candles.map((c) => c.time);
      state.candleTimeSet = new Set(state.candleTimes);
      state.candleIndexMap = new Map(state.candleTimes.map((t, i) => [t, i]));
      state.replay.tradesPrepared = prepareReplayTrades(data.trades || []);
      state.replay.newsPrepared = prepareReplayNews(data.trades || []);
      state.replay.lastToastKey = '';

      const dec = data.summary?.decimals ?? 2;
      const minMove = Number((1 / Math.pow(10, dec)).toFixed(dec));
      if (state.candleSeries) {
        state.candleSeries.applyOptions({
          priceFormat: { type: 'price', precision: dec, minMove }
        });
      }

      renderSummary(data.summary);
      renderEquityChart(data.trades || []);
      renderYearlyTable(data.yearlyBreakdown || []);
      renderCatalystTable(data.byCatalyst || []);
      if (typeof window.renderV2ExtraAnalytics === 'function') {
        window.renderV2ExtraAnalytics(data.trades || [], data.summary || {});
      }
      applyTradeFilters();

      if ($('autoReplay').checked && state.candles.length > 0) {
        startReplay(getFirstReplayStartIdx());
      } else {
        showFullChart();
      }

      $('selectedTradeInfo').textContent = 'Klik salah satu baris di tab Daftar Transaksi untuk menyorot level Entry / SL / TP pada chart.';

      const m = data.dataMeta || {};
      const warns = Array.isArray(m.warnings) ? m.warnings : [];
      const bannerHtml = [
        `<span><b>OK</b> (${elapsed}s)</span>`,
        `<span>Feed: <b>${esc(m.feed)}</b></span>`,
        `<span>Bars: <b>${esc(m.barCount)}</b> (${esc(data.candlesFormat)})</span>`,
        `<span>News: <b>${esc(m.newsSource)}</b></span>`,
        m.tvWindows ? `<span>TV: <b>${esc(m.tvWindows)}</b></span>` : '',
        m.actualStartISO ? `<span>Actual: ${esc(m.actualStartISO.slice(0, 10))} → ${esc((m.actualEndISO || '').slice(0, 10))}</span>` : '',
        warns.length ? `<span style="color:#fcd34d;">⚠ ${esc(warns.join(' | '))}</span>` : ''
      ].filter(Boolean).join('');
      setStatus(bannerHtml, warns.length ? 'warn' : '');
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== state.runSeq) return;
      setStatus(`Gagal menjalankan backtest: ${esc(err.message || err)}`, 'error');
    } finally {
      if (seq === state.runSeq) {
        state.runAbort = null;
        state.isLoading = false;
        $('runBtn').disabled = false;
        $('compareBtn').disabled = state.isComparing;
      }
    }
  }

  async function runCompareLab() {
    if (state.isComparing) return;
    const tf = $('tfSelect').value;
    const maxDays = TF_MAX_DAYS[tf] || 6600;
    const span = daysBetweenIso($('startDate').value, $('endDate').value);
    if (span <= 0 || span > maxDays) {
      setStatus(`Rentang tanggal tidak valid untuk ${tf} (maks ${maxDays} hari).`, 'error');
      return;
    }

    state.isComparing = true;
    $('compareBtn').disabled = true;
    activateTab('compare');

    const scenarios = [
      { name: 'Konfigurasi Aktif', overrides: {} },
      { name: 'Auto BE ON (1:1)', overrides: { autoBe: '1', beTriggerR: '1' } },
      { name: 'Auto BE OFF', overrides: { autoBe: '0' } },
      { name: 'SINGLE_ACTIVE (no BE)', overrides: { positionPolicy: 'SINGLE_ACTIVE', autoBe: '0' } },
      { name: 'Compare: FORECAST (BE)', overrides: { compareMode: 'FORECAST', autoBe: '1' } }
    ];

    const body = $('compareBody');
    const results = [];
    const renderRows = () => {
      const doneHtml = results.map((item) => {
        if (item.err) {
          return `<tr><td><b>${esc(item.name)}</b></td><td colspan="8" class="neg">${esc(item.err)}</td></tr>`;
        }
        const st = item.s;
        return `
          <tr>
            <td><b>${esc(item.name)}</b></td>
            <td class="ctr">${st.closedTrades}${st.openTrades ? ` (+${st.openTrades})` : ''}</td>
            <td class="ctr">${st.wins} / ${st.beCount} / ${st.losses}</td>
            <td class="ctr">${fmtNum(st.winRate, 1)}%</td>
            <td class="ctr neu">${fmtNum(st.nonLossRate, 1)}%</td>
            <td class="num ${pnlClass(st.netPips)}"><b>${fmtPips(st.netPips)}</b></td>
            <td class="num ${pnlClass(st.expectancyPips)}">${fmtPips(st.expectancyPips)}</td>
            <td class="ctr">${fmtPf(st.profitFactor)}</td>
            <td class="num neg">${fmtNum(st.maxDrawdownPips, 0)}</td>
          </tr>
        `;
      }).join('');
      const pendingHtml = results.length < scenarios.length
        ? `<tr><td class="empty-cell" colspan="9">Memproses skenario ${results.length + 1}/${scenarios.length}: ${esc(scenarios[results.length].name)}...</td></tr>`
        : '';
      body.innerHTML = doneHtml + pendingHtml;
    };

    try {
      for (const sc of scenarios) {
        renderRows();
        try {
          const url = buildUrl(readParams({ includeCandles: false, overrides: sc.overrides }));
          const r = await fetch(url);
          const j = await r.json();
          if (!r.ok || !j.ok) results.push({ name: sc.name, err: j.error || `HTTP ${r.status}` });
          else results.push({ name: sc.name, s: j.summary });
        } catch (e) {
          results.push({ name: sc.name, err: String(e.message || e) });
        }
      }
      renderRows();
    } finally {
      state.isComparing = false;
      $('compareBtn').disabled = false;
    }
  }

  function exportCsv() {
    const list = state.filteredTrades.length ? state.filteredTrades : (state.lastResponse?.trades || []);
    if (!list.length) {
      setStatus('Belum ada data transaksi untuk diekspor.', 'warn');
      return;
    }
    const cols = [
      'dateISO', 'timeWIB', 'code', 'event', 'previous', 'forecast', 'actual',
      'newsDirection', 'effectiveBias', 'ruleApplied', 'instrument', 'timeframe',
      'entryWIB', 'entryPrice', 'origSlPrice', 'slPrice', 'tpPrice', 'beWIB',
      'exitWIB', 'exitPrice', 'durationBars', 'barsWaited', 'tradeStatus', 'outcome',
      'pipsResult', 'floatingPips'
    ];
    const csvEsc = (val) => {
      const s = String(val ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(',')];
    for (const tr of list) {
      lines.push(cols.map((k) => csvEsc(tr[k])).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    const pair = $('pairSelect').value;
    const tf = $('tfSelect').value;
    a.href = URL.createObjectURL(blob);
    a.download = `backtest-v2_${pair}_${tf}_${$('startDate').value}_${$('endDate').value}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
  }

  function activateTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  }

  function refreshMarkersOnly() {
    if (!state.candleSeries || !state.candles.length) return;
    const cutoff = state.replay.isActive ? state.candles[state.replay.index].time : Infinity;
    const { markers, key } = buildMarkersForCutoff(cutoff);
    state.candleSeries.setMarkers(markers);
    state.replay.lastMarkerKey = key;
  }

  function wireEvents() {
    [...PERSIST_VALUE_IDS, ...PERSIST_CHECK_IDS].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => {
        if (id === 'pairSelect') {
          if (el.value === 'EURUSD') {
            $('slPips').value = '25';
            $('tpPips').value = '50';
          } else {
            $('slPips').value = '250';
            $('tpPips').value = '500';
          }
        } else if (id === 'tfSelect') {
          updateTfLimitHint(true);
        } else if (id === 'startDate' || id === 'endDate') {
          updateTfLimitHint(false);
        } else if (id === 'markerMode') {
          refreshMarkersOnly();
        }
        if (['pairSelect', 'tfSelect', 'startDate', 'endDate'].includes(id) && state.isLoading) {
          cancelActiveRun('Parameter diubah saat memuat — klik ▶ Jalankan Backtest untuk memuat ulang.');
        }
        saveFormState();
      });
    });

    $('runBtn').addEventListener('click', runBacktest);
    $('compareBtn').addEventListener('click', runCompareLab);
    $('exportCsvBtn').addEventListener('click', exportCsv);

    $('replayPlayBtn').addEventListener('click', () => {
      if (state.replay.playing) stopReplay();
      else startReplay();
    });
    $('replayNextNewsBtn').addEventListener('click', jumpToNextNewsReplay);
    $('replayFullBtn').addEventListener('click', showFullChart);
    $('replaySlider').addEventListener('input', (e) => {
      if (!state.candles.length) return;
      stopReplay();
      renderReplayAt(Number(e.target.value), { follow: true });
    });

    $('filterOutcome').addEventListener('change', applyTradeFilters);
    $('filterCat').addEventListener('change', applyTradeFilters);
    $('filterSearch').addEventListener('input', applyTradeFilters);

    $('tradesBody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-idx]');
      if (!tr) return;
      focusTradeOnChart(Number(tr.dataset.idx));
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.range;
        const end = todayIsoUtc();
        $('endDate').value = end;
        if (key === '30d') $('startDate').value = shiftDaysIso(end, -28);
        else if (key === '90d') $('startDate').value = shiftDaysIso(end, -88);
        else if (key === '1y') $('startDate').value = shiftDaysIso(end, -360);
        else if (key === '2y') $('startDate').value = shiftDaysIso(end, -720);
        else if (key === '5y') $('startDate').value = shiftDaysIso(end, -1800);
        updateTfLimitHint(true);
        if (state.isLoading) {
          cancelActiveRun('Rentang diubah saat memuat — klik ▶ Jalankan Backtest untuk memuat ulang.');
        }
        saveFormState();
      });
    });

    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        const isEur = $('pairSelect').value === 'EURUSD';
        if (p === 'base') {
          $('slPips').value = isEur ? '25' : '250';
          $('tpPips').value = isEur ? '50' : '500';
          $('autoBe').checked = true;
          $('positionPolicy').value = 'ALLOW_ALL';
        } else if (p === 'wide') {
          $('slPips').value = isEur ? '50' : '500';
          $('tpPips').value = isEur ? '100' : '1000';
          $('autoBe').checked = false;
          $('positionPolicy').value = 'ALLOW_ALL';
        }
        saveFormState();
      });
    });
  }

  function boot() {
    const restored = restoreFormState();
    if (!restored) {
      $('endDate').value = todayIsoUtc();
      $('startDate').value = '2020-01-01';
    }
    updateTfLimitHint(false);
    initCharts();
    wireEvents();
    runBacktest();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
