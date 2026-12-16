(function () {
  let isPatchingAnalytics = false;

  function enforceIsolatedAnalytics() {
    try {
    if (Array.isArray(explicitClosedTrades) && typeof window.__NORMALIZE_XAU_TRADE__ === 'function') {
      explicitClosedTrades = trades.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
    } else if ((!Array.isArray(explicitClosedTrades) || trades.length === 0) && typeof window.__GET_LIVE_SESSION_TRADES__ === 'function') {
      explicitClosedTrades = window.__GET_LIVE_SESSION_TRADES__();
    }
    if (isPatchingAnalytics) return;
    if (typeof window.__SYNC_ISOLATED_ANALYTICS__ !== 'function') return;
    isPatchingAnalytics = true;
    try {
      const st = window.__XAU_SIM_BRIDGE__ ? window.__XAU_SIM_BRIDGE__.getState() : null;
      if (st) {
        window.__SYNC_ISOLATED_ANALYTICS__(st.initialBalance, st.closedTrades);
      } else {
        window.__SYNC_ISOLATED_ANALYTICS__();
      }
    } catch (_) {
    } finally {
      setTimeout(() => { isPatchingAnalytics = false; }, 25);
    }
  }

  if (typeof window.renderReplayState === 'function') {
    const prevRender = window.renderReplayState;
    window.renderReplayState = function () {
      const out = prevRender.apply(this, arguments);
      enforceIsolatedAnalytics();
      return out;
    };
  }

  function attachAnalyticsObserver() {
    const ddEl = document.getElementById('statDD');
    if (ddEl && window.MutationObserver) {
      const obs = new MutationObserver(() => {
        if (!isPatchingAnalytics) enforceIsolatedAnalytics();
      });
      obs.observe(ddEl, { childList: true, characterData: true });
    }
    enforceIsolatedAnalytics();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(attachAnalyticsObserver, 250));
  } else {
    setTimeout(attachAnalyticsObserver, 250);
  }
})();


  } catch (_anaErr) { console.warn("[AnalyticsGuard]", _anaErr);   }

// === EXTENDED MYFXBOOK METRICS (11 METRIK LENGKAP PER SESI) ===
(function () {
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function parseEpochSec(val) {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'number') return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
    const s = String(val).trim();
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

  function formatShortDate(tr) {
    const sec = parseEpochSec(tr.exitTime ?? tr.closeTime ?? tr.entryTime ?? tr.openTime ?? tr.time);
    if (!sec) return '-';
    const d = new Date((sec + 7 * 3600) * 1000);
    const mon = MONTHS_EN[d.getUTCMonth()] || 'Jan';
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${mon} ${day}`;
  }

  function formatCommaNumber(num, decimals) {
    const absStr = Math.abs(num).toFixed(decimals);
    const parts = absStr.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function formatHoldDuration(avgSec) {
    if (!avgSec || avgSec <= 0) return '0m';
    const totalMins = Math.round(avgSec / 60);
    const days = Math.floor(totalMins / 1440);
    const remMins = totalMins % 1440;
    const hours = Math.floor(remMins / 60);
    const mins = remMins % 60;
    if (days >= 1) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours >= 1) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${Math.max(1, mins)}m`;
  }

  function getActiveSessionSnapshot() {
    try {
      const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
      const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
      if (rawList) {
        const list = JSON.parse(rawList);
        const found = list.find((s) => s.id === activeId);
        if (found) return found;
      }
    } catch (_) {}
    if (window.__XAU_SIM_BRIDGE__ && window.__XAU_SIM_BRIDGE__.getState) {
      return window.__XAU_SIM_BRIDGE__.getState();
    }
    return { initialBalance: 10000, balance: 10000, closedTrades: [] };
  }

  function ensureExtendedContainer() {
    const ddEl = document.getElementById('statDD');
    const card = ddEl ? ddEl.closest('.card') : null;
    if (!card) return null;

    let ext = document.getElementById('myfxbookExtendedStatsContainer');
    if (!ext) {
      ext = document.createElement('div');
      ext.id = 'myfxbookExtendedStatsContainer';
      ext.className = 'mfb-ext-box';
      const threeNewsBox = document.getElementById('threeNewsOnlyContainer');
      if (threeNewsBox) {
        card.insertBefore(ext, threeNewsBox);
      } else {
        card.appendChild(ext);
      }
    }
    return ext;
  }

  function renderExtendedMyfxbookMetrics(explicitInitBal, explicitTrades) {
    const container = ensureExtendedContainer();
    if (!container) return;

    const ses = getActiveSessionSnapshot();
    const initBal = Number(explicitInitBal ?? ses.initialBalance) || 10000;
    const trades = Array.isArray(explicitTrades)
      ? explicitTrades
      : (Array.isArray(ses.closedTrades) ? ses.closedTrades : []);

    let maxWinStreak = 0, curWinStreak = 0;
    let maxLossStreak = 0, curLossStreak = 0;
    let longTotal = 0, longWon = 0;
    let shortTotal = 0, shortWon = 0;
    let bestDollarTr = null, worstDollarTr = null;
    let bestPipTr = null, worstPipTr = null;
    let totalHoldSec = 0;
    let netPnl = 0;
    let minSec = Infinity, maxSec = -Infinity;

    for (let i = 0; i < trades.length; i++) {
      const tr = trades[i];
      const pnl = Number(tr.pnl ?? tr.profit ?? 0) || 0;
      const pips = Number((Number(tr.pips) || 0) ?? 0) || 0;
      const dirRaw = String(tr.type ?? tr.side ?? tr.direction ?? 'BUY').toUpperCase();
      const isSell = dirRaw.includes('SELL');

      netPnl += pnl;

      if (pnl > 0) {
        curWinStreak++;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
        curLossStreak = 0;
      } else if (pnl < 0) {
        curLossStreak++;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
        curWinStreak = 0;
      }

      if (isSell) {
        shortTotal++;
        if (pnl > 0) shortWon++;
      } else {
        longTotal++;
        if (pnl > 0) longWon++;
      }

      if (!bestDollarTr || pnl > (Number(bestDollarTr.pnl ?? bestDollarTr.profit ?? 0) || 0)) bestDollarTr = tr;
      if (!worstDollarTr || pnl < (Number(worstDollarTr.pnl ?? worstDollarTr.profit ?? 0) || 0)) worstDollarTr = tr;
      if (!bestPipTr || pips > (Number(bestPipTr.pips ?? 0) || 0)) bestPipTr = tr;
      if (!worstPipTr || pips < (Number(worstPipTr.pips ?? 0) || 0)) worstPipTr = tr;

      const entrySec = parseEpochSec(tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp);
      const exitSec = parseEpochSec(tr.exitTime ?? tr.closeTime);
      if (entrySec && entrySec < minSec) minSec = entrySec;
      if (exitSec && exitSec > maxSec) maxSec = exitSec;
      else if (entrySec && entrySec > maxSec) maxSec = entrySec;

      if (entrySec && exitSec && exitSec > entrySec) {
        totalHoldSec += (exitSec - entrySec);
      } else {
        const bars = Number(tr.holdBars ?? (Number(tr.bars) || 1) ?? 1) || 1;
        totalHoldSec += bars * 4 * 3600;
      }
    }

    const endingBalance = trades.length ? (initBal + netPnl) : (Number(ses.balance) || initBal);
    const totalReturnRatio = initBal > 0 ? ((endingBalance - initBal) / initBal) : 0;

    const startIsoSec = ses.appliedStartIso ? parseEpochSec(ses.appliedStartIso + ' 00:00') : null;
    const endIsoSec = ses.appliedEndIso ? parseEpochSec(ses.appliedEndIso + ' 23:59') : null;
    let spanDays = 1;
    if (startIsoSec && endIsoSec && endIsoSec > startIsoSec && ses.appliedStartIso !== '2020-01-01') {
      spanDays = Math.max(1, (endIsoSec - startIsoSec) / 86400);
    } else if (Number.isFinite(minSec) && Number.isFinite(maxSec) && maxSec > minSec) {
      spanDays = Math.max(1, (maxSec - minSec) / 86400);
    }

    function calcPeriodPct(targetDays) {
      if (!trades.length || totalReturnRatio === 0) return 0;
      if (1 + totalReturnRatio <= 0) return -100;
      const effectiveSpan = Math.max(spanDays, 1);
      if (targetDays >= 360 && effectiveSpan >= 320 && effectiveSpan <= 370) {
        return totalReturnRatio * 100;
      }
      return (Math.pow(1 + totalReturnRatio, targetDays / effectiveSpan) - 1) * 100;
    }

    const dailyPct = calcPeriodPct(1);
    const monthlyPct = calcPeriodPct(30.4375);
    const yearlyPct = calcPeriodPct(365.25);

    const fmtPct = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
    const pctColor = (v) => (v > 0 ? '#34d399' : (v < 0 ? '#f87171' : '#cbd5e1'));

    const longPct = longTotal > 0 ? ((longWon / longTotal) * 100).toFixed(1) : '0.0';
    const shortPct = shortTotal > 0 ? ((shortWon / shortTotal) * 100).toFixed(1) : '0.0';
    const avgHoldText = trades.length > 0 ? formatHoldDuration(totalHoldSec / trades.length) : '-';

    const bestDollarVal = bestDollarTr ? (Number(bestDollarTr.pnl ?? bestDollarTr.profit ?? 0) || 0) : 0;
    const worstDollarVal = worstDollarTr ? (Number(worstDollarTr.pnl ?? worstDollarTr.profit ?? 0) || 0) : 0;
    const bestPipVal = bestPipTr ? (Number(bestPipTr.pips ?? 0) || 0) : 0;
    const worstPipVal = worstPipTr ? (Number(worstPipTr.pips ?? 0) || 0) : 0;

    const bestDollarText = bestDollarTr
      ? `(${formatShortDate(bestDollarTr)}) ${bestDollarVal >= 0 ? '+' : '-'}$${formatCommaNumber(bestDollarVal, 2)}`
      : '-';
    const worstDollarText = worstDollarTr
      ? `(${formatShortDate(worstDollarTr)}) ${worstDollarVal >= 0 ? '+' : '-'}$${formatCommaNumber(worstDollarVal, 2)}`
      : '-';
    const bestPipText = bestPipTr
      ? `(${formatShortDate(bestPipTr)}) ${bestPipVal >= 0 ? '+' : '-'}${formatCommaNumber(bestPipVal, 1)}`
      : '-';
    const worstPipText = worstPipTr
      ? `(${formatShortDate(worstPipTr)}) ${worstPipVal >= 0 ? '+' : '-'}${formatCommaNumber(worstPipVal, 1)}`
      : '-';

    const balColor = endingBalance >= initBal ? '#34d399' : '#f87171';

    container.innerHTML = `
      <div class="mfb-ext-title">
        <span>📊 STATISTIK LANJUTAN MYFXBOOK</span>
        <span style="color:${balColor};font-family:'JetBrains Mono',monospace;">Saldo: $${formatCommaNumber(endingBalance, 2)}</span>
      </div>

      <div class="mfb-growth-grid">
        <div class="mfb-growth-card">
          <small>KENAIKAN HARIAN</small>
          <strong style="color:${pctColor(dailyPct)};">${fmtPct(dailyPct)}</strong>
        </div>
        <div class="mfb-growth-card">
          <small>KENAIKAN BULANAN</small>
          <strong style="color:${pctColor(monthlyPct)};">${fmtPct(monthlyPct)}</strong>
        </div>
        <div class="mfb-growth-card">
          <small>KENAIKAN TAHUNAN</small>
          <strong style="color:${pctColor(yearlyPct)};">${fmtPct(yearlyPct)}</strong>
        </div>
      </div>

      <div class="mfb-detail-grid">
        <div class="mfb-stat-item">
          <small>Saldo Akhir</small>
          <strong style="color:${balColor};">$${formatCommaNumber(endingBalance, 2)}</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Rata-rata Durasi Hold</small>
          <strong>${avgHoldText}</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Kemenangan Beruntun</small>
          <strong style="color:#34d399;">${maxWinStreak}x</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Kekalahan Beruntun</small>
          <strong style="color:#f87171;">${maxLossStreak}x</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Posisi Long Menang</small>
          <strong style="color:#34d399;">${longWon}/${longTotal} (${longPct}%)</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Short Menang</small>
          <strong style="color:#38bdf8;">${shortWon}/${shortTotal} (${shortPct}%)</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Trade Terbaik ($)</small>
          <strong style="color:#34d399;">${bestDollarText}</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Transaksi Terburuk ($)</small>
          <strong style="color:#f87171;">${worstDollarText}</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Trade Terbaik (Pip)</small>
          <strong style="color:#34d399;">${bestPipText}</strong>
        </div>
        <div class="mfb-stat-item">
          <small>Trade Terburuk (Pip)</small>
          <strong style="color:#f87171;">${worstPipText}</strong>
        </div>
      </div>
    `;
  }

  if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
    const baseAnalyticsSync = window.__SYNC_ISOLATED_ANALYTICS__;
    window.__SYNC_ISOLATED_ANALYTICS__ = function (initBal, trades) {
      const res = baseAnalyticsSync.apply(this, arguments);
      renderExtendedMyfxbookMetrics(initBal, trades);
      return res;
    };
  } else {
    window.__SYNC_ISOLATED_ANALYTICS__ = function (initBal, trades) {
      renderExtendedMyfxbookMetrics(initBal, trades);
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(() => renderExtendedMyfxbookMetrics(), 350));
  } else {
    setTimeout(() => renderExtendedMyfxbookMetrics(), 350);
  }
})();
