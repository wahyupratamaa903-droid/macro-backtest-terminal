// === MODULAR MYFXBOOK ANALYTICS & EXTENDED 11 METRICS ENGINE ===
(function () {
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function parseEpochSec(val) {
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

  function formatShortDate(tr) {
    const sec = parseEpochSec(tr.entryTime ?? tr.openTime ?? tr.time ?? tr.exitTime ?? tr.closeTime);
    if (!sec) return '-';
    const d = new Date((sec + 7 * 3600) * 1000);
    const mon = MONTHS_EN[d.getUTCMonth()] || 'Jan';
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${mon} ${day}`;
  }

  function formatCommaNumber(num, decimals) {
    const safe = Number.isFinite(num) ? num : 0;
    const absStr = Math.abs(safe).toFixed(decimals);
    const parts = absStr.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function formatHoldDuration(avgSec) {
    if (!avgSec || !Number.isFinite(avgSec) || avgSec <= 0) return '0m';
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
        const found = Array.isArray(list) ? list.find((s) => s.id === activeId) : null;
        if (found) return found;
      }
    } catch (_) {}
    if (window.__XAU_SIM_BRIDGE__ && typeof window.__XAU_SIM_BRIDGE__.getState === 'function') {
      return window.__XAU_SIM_BRIDGE__.getState();
    }
    return { initialBalance: 10000, balance: 10000, closedTrades: [] };
  }

  function resolveCleanTrades(explicitTrades) {
    let rawArr = [];
    if (Array.isArray(explicitTrades)) {
      rawArr = explicitTrades;
    } else if (typeof window.__GET_LIVE_SESSION_TRADES__ === 'function') {
      rawArr = window.__GET_LIVE_SESSION_TRADES__();
    } else {
      const ses = getActiveSessionSnapshot();
      rawArr = Array.isArray(ses.closedTrades) ? ses.closedTrades : [];
    }

    if (typeof window.__NORMALIZE_XAU_TRADE__ === 'function') {
      return rawArr.map((t, idx) => window.__NORMALIZE_XAU_TRADE__(t, idx)).filter(Boolean);
    }
    return rawArr.filter((t) => t && Number(t.entryPrice ?? t.entry ?? 0) > 0);
  }

  function drawIsolatedEquityCurve(card, initBal, equityPoints) {
    if (!card) return;
    const canvas = card.querySelector('canvas');
    if (!canvas || !canvas.getContext) return;
    window.__MYFXBOOK_OWNS_CANVAS__ = true;

    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(260, Math.floor(rect.width || canvas.clientWidth || 320));
    const cssH = Math.max(110, Math.floor(rect.height || canvas.clientHeight || 130));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const padX = 10;
    const padY = 14;
    const plotW = cssW - padX * 2;
    const plotH = cssH - padY * 2;

    // Grid horizontal halus
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 3; g++) {
      const gy = padY + (plotH * g) / 3;
      ctx.beginPath();
      ctx.moveTo(padX, gy);
      ctx.lineTo(cssW - padX, gy);
      ctx.stroke();
    }

    const pts = equityPoints.length >= 2 ? equityPoints : [initBal, initBal];
    let minVal = Math.min(...pts, initBal);
    let maxVal = Math.max(...pts, initBal);
    if (maxVal === minVal) {
      minVal -= 100;
      maxVal += 100;
    }
    const span = maxVal - minVal;

    const toX = (i) => padX + (plotW * i) / (pts.length - 1);
    const toY = (v) => padY + plotH - ((v - minVal) / span) * plotH;

    // Garis baseline modal awal
    const baseY = toY(initBal);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padX, baseY);
    ctx.lineTo(cssW - padX, baseY);
    ctx.stroke();
    ctx.setLineDash([]);

    const lastVal = pts[pts.length - 1];
    const isProfit = lastVal >= initBal;
    const lineColor = isProfit ? '#22c55e' : '#ef4444';

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = toX(i);
      const y = toY(pts[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.restore();
  }

  function ensureExtendedContainer(card) {
    if (!card) return null;
    let ext = document.getElementById('myfxbookExtendedStatsContainer');
    if (!ext) {
      ext = document.createElement('div');
      ext.id = 'myfxbookExtendedStatsContainer';
      ext.className = 'mfb-ext-box';
      const threeNewsBox = document.getElementById('threeNewsOnlyContainer');
      if (threeNewsBox && threeNewsBox.parentElement === card) {
        card.insertBefore(ext, threeNewsBox);
      } else {
        card.appendChild(ext);
      }
    }
    return ext;
  }

  window.__REFRESH_MYFXBOOK_ANALYTICS__ = renderAllMyfxbookAnalytics;
  function renderAllMyfxbookAnalytics(explicitInitBal, explicitTrades) {
    try {
      const ddEl = document.getElementById('statDD');
      const card = ddEl ? ddEl.closest('.card') : null;
      const ses = getActiveSessionSnapshot();
      const initBal = Number(explicitInitBal ?? ses.initialBalance) || 10000;
      const trades = resolveCleanTrades(explicitTrades).slice();
      if (trades.length > 1) {
        const tFirst = parseEpochSec(trades[0].exitTime ?? trades[0].entryTime) || 0;
        const tLast = parseEpochSec(trades[trades.length - 1].exitTime ?? trades[trades.length - 1].entryTime) || 0;
        if (tFirst > 0 && tLast > 0 && tFirst > tLast) trades.reverse();
      }

      let wins = 0;
      let grossProfit = 0;
      let grossLoss = 0;
      let netPnl = 0;
      let netPips = 0;
      let totalBars = 0;

      let peakBal = initBal;
      let curBal = initBal;
      let maxDdPct = 0;
      const equityCurve = [initBal];

      let maxWinStreak = 0, curWinStreak = 0;
      let maxLossStreak = 0, curLossStreak = 0;
      let losses = 0, beCount = 0;
        let longTotal = 0, longWon = 0, longLost = 0;
        let shortTotal = 0, shortWon = 0, shortLost = 0;
      let trackedCount = 0;
      let hit2RNoRetestCount = 0;
      let retestAfter1RCount = 0;
      let pureDirectLossCount = 0;
      let bestDollarTr = null, worstDollarTr = null;
      let bestPipTr = null, worstPipTr = null;
      let totalHoldSec = 0;
      let minSec = Infinity, maxSec = -Infinity;

      for (let i = 0; i < trades.length; i++) {
        const tr = trades[i];
        const pnl = Number.isFinite(Number(tr.pnl ?? tr.profit)) ? Number(tr.pnl ?? tr.profit) : 0;
        const pips = Number.isFinite(Number(tr.pips)) ? Number(tr.pips) : 0;
        const rawBars = (Number.isFinite(Number(tr.barsHeld)) && Number(tr.barsHeld) > 0) ? Number(tr.barsHeld) : Number(tr.bars ?? tr.durationBars);
        const hasValidBars = Number.isFinite(rawBars) && rawBars > 0;
        const bars = hasValidBars ? rawBars : 1;
        const dirRaw = String(tr.type ?? tr.side ?? tr.direction ?? 'BUY').toUpperCase();
        const isSell = dirRaw.includes('SELL');

        netPnl += pnl;
        netPips += pips;
        totalBars += bars;

        curBal += pnl;
        equityCurve.push(curBal);
        if (curBal > peakBal) peakBal = curBal;
        if (peakBal > 0) {
          const dd = ((peakBal - curBal) / peakBal) * 100;
          if (dd > maxDdPct) maxDdPct = dd;
        }

        if (pnl > 0) {
          wins++;
          grossProfit += pnl;
          curWinStreak++;
          if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
          curLossStreak = 0;
        } else if (pnl < 0) {
          losses++;
          grossLoss += Math.abs(pnl);
          curLossStreak++;
          if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
          curWinStreak = 0;
        } else {
          beCount++;
          curWinStreak = 0;
          curLossStreak = 0;
        }

        if (isSell) {
          shortTotal++;
          if (pnl > 0) shortWon++;
          else if (pnl < 0) shortLost++;
        } else {
          longTotal++;
          if (pnl > 0) longWon++;
          else if (pnl < 0) longLost++;
        }

        if (tr.pathTracked === true) {
        trackedCount++;
        const trReason = String(tr.reason ?? tr.closeReason ?? tr.exitReason ?? '').toUpperCase();
        const is2RNoRetest = tr.hit2RNoRetest === true;
        const isRetest1R = !is2RNoRetest && tr.retestEntryAfter1R === true;
        const isPureLoss = !is2RNoRetest && !isRetest1R && (
          tr.pureDirectLoss === true ||
          (pnl < 0 && /SL\s*HIT|^SL$/.test(trReason) && tr.hit1R !== true)
        );
        if (is2RNoRetest) hit2RNoRetestCount++;
        else if (isRetest1R) retestAfter1RCount++;
        else if (isPureLoss) pureDirectLossCount++;
      }

        if (pnl > 0 && (!bestDollarTr || pnl > (Number(bestDollarTr.pnl ?? bestDollarTr.profit ?? 0) || 0))) bestDollarTr = tr;
      if (pnl < 0 && (!worstDollarTr || pnl < (Number(worstDollarTr.pnl ?? worstDollarTr.profit ?? 0) || 0))) worstDollarTr = tr;
      if (pips > 0 && (!bestPipTr || pips > (Number(bestPipTr.pips ?? 0) || 0))) bestPipTr = tr;
      if (pips < 0 && (!worstPipTr || pips < (Number(worstPipTr.pips ?? 0) || 0))) worstPipTr = tr;

        const entrySec = parseEpochSec(tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp);
        const exitSec = parseEpochSec(tr.exitTime ?? tr.closeTime);
        if (entrySec && entrySec < minSec) minSec = entrySec;
        if (exitSec && exitSec > maxSec) maxSec = exitSec;
        else if (entrySec && entrySec > maxSec) maxSec = entrySec;

        if (hasValidBars) {
          totalHoldSec += bars * 4 * 3600;
        } else if (entrySec && exitSec && exitSec > entrySec) {
          totalHoldSec += (exitSec - entrySec);
        } else {
          totalHoldSec += bars * 4 * 3600;
        }
      }

      const totalCount = trades.length;
      const decided = wins + losses;
        const winRate = decided > 0 ? (wins / decided) * 100 : 0;
        const allTradesWr = totalCount > 0 ? (wins / totalCount) * 100 : 0;
      const pf = grossLoss > 0 ? (grossProfit / grossLoss) : (grossProfit > 0 ? 99.99 : 0);
      const avgBars = totalCount > 0 ? (totalBars / totalCount) : 0;

      // Update 6 kartu utama Myfxbook
      const wrEl = document.getElementById('statWinRate') || document.getElementById('statWR');
      const pipsEl = document.getElementById('statPips');
      const pfEl = document.getElementById('statPF');
      const tradesEl = document.getElementById('statTrades');
      const holdEl = document.getElementById('statHold');

      if (wrEl) {
          wrEl.textContent = `${winRate.toFixed(1)}%`;
          wrEl.title = `${wins}W / ${losses}L / ${beCount}BE (${allTradesWr.toFixed(1)}% incl. BE)`;
        }
      if (pipsEl) {
        pipsEl.textContent = `${netPips >= 0 ? '+' : ''}${netPips.toFixed(1)}`;
        pipsEl.style.color = netPips >= 0 ? '#34d399' : '#f87171';
      }
      if (pfEl) pfEl.textContent = pf.toFixed(2);
      const liveM = (typeof window !== 'undefined' && window.__SIM_LIVE_METRICS__) ? window.__SIM_LIVE_METRICS__ : null;
      const hasOpenLive = !!(liveM && liveM.openCount > 0 && Number.isFinite(liveM.equity));
      if (hasOpenLive) {
        equityCurve.push(liveM.equity);
        if (liveM.equity > peakBal) peakBal = liveM.equity;
        if (peakBal > 0) {
          const liveDd = ((peakBal - liveM.equity) / peakBal) * 100;
          if (liveDd > maxDdPct) maxDdPct = liveDd;
        }
      }
      let effectiveMaxDdPct = maxDdPct;
      if (totalCount === 0 && !hasOpenLive) {
        effectiveMaxDdPct = 0;
      } else if (
        liveM &&
        liveM.closedCount === totalCount &&
        Number.isFinite(liveM.maxDrawdownPct) &&
        liveM.maxDrawdownPct >= 0 &&
        liveM.maxDrawdownPct <= 100 &&
        liveM.maxDrawdownPct > effectiveMaxDdPct
      ) {
        effectiveMaxDdPct = liveM.maxDrawdownPct;
      }

      if (ddEl) ddEl.textContent = `${effectiveMaxDdPct.toFixed(2)}%`;
      if (tradesEl) tradesEl.textContent = String(totalCount);
      if (holdEl) holdEl.textContent = `${avgBars.toFixed(1)} bar`;

      drawIsolatedEquityCurve(card, initBal, equityCurve);

      // Update 11 metrik lanjutan Myfxbook
      const container = ensureExtendedContainer(card);
      if (!container) return;

      const endingBalance = totalCount > 0 ? (initBal + netPnl) : (Number(ses.balance) || initBal);
      const totalReturnRatio = initBal > 0 ? ((endingBalance - initBal) / initBal) : 0;

      const bridgeSt = (window.__XAU_SIM_BRIDGE__ && typeof window.__XAU_SIM_BRIDGE__.getState === 'function')
        ? window.__XAU_SIM_BRIDGE__.getState()
        : {};
      const effStartIso = ses.appliedStartIso || bridgeSt.appliedStartIso || '';
      const effEndIso = ses.appliedEndIso || bridgeSt.appliedEndIso || '';
      const startIsoSec = effStartIso ? parseEpochSec(effStartIso + ' 00:00') : null;
      const endIsoSec = effEndIso ? parseEpochSec(effEndIso + ' 23:59') : null;
      let spanDays = 1;
      if (startIsoSec && endIsoSec && endIsoSec > startIsoSec && effStartIso !== '2010-01-01') {
        spanDays = Math.max(1, (endIsoSec - startIsoSec) / 86400);
      } else if (Number.isFinite(minSec) && Number.isFinite(maxSec) && maxSec > minSec) {
        spanDays = Math.max(1, (maxSec - minSec) / 86400);
      }

      function calcPeriodPct(targetDays) {
        if (!totalCount || totalReturnRatio === 0) return 0;
        if (1 + totalReturnRatio <= 0) return -100;
        const effectiveSpan = Math.max(spanDays, 1);
        if (effectiveSpan < targetDays) return totalReturnRatio * 100;
        if (targetDays >= 360 && effectiveSpan >= 320 && effectiveSpan <= 370) {
          return totalReturnRatio * 100;
        }
        return (Math.pow(1 + totalReturnRatio, targetDays / effectiveSpan) - 1) * 100;
      }

      const dailyPct = calcPeriodPct(1);
      const monthlyPct = calcPeriodPct(30.4375);
      const yearlyPct = calcPeriodPct(365.25);

      const fmtPct = (v) => {
        const clean = Math.abs(v) < 0.005 ? 0 : v;
        return `${clean >= 0 ? '+' : ''}${clean.toFixed(2)}%`;
      };
      const pctColor = (v) => (v > 0 ? '#34d399' : (v < 0 ? '#f87171' : '#cbd5e1'));

      const longDecided = longWon + longLost;
        const shortDecided = shortWon + shortLost;
        const longPct = longDecided > 0 ? ((longWon / longDecided) * 100).toFixed(1) : '0.0';
        const shortPct = shortDecided > 0 ? ((shortWon / shortDecided) * 100).toFixed(1) : '0.0';
      const avgHoldText = totalCount > 0 ? formatHoldDuration(totalHoldSec / totalCount) : '-';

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

        <div class="mfb-ext-title" style="margin-top:10px;">
          <span>🧭 PERILAKU JALUR HARGA (1R / 2R / SL)</span>
          <span style="color:#94a3b8;font-size:10px;font-family:'JetBrains Mono',monospace;">${trackedCount}/${totalCount} terlacak</span>
        </div>
        <div class="mfb-growth-grid">
          <div class="mfb-growth-card">
            <small>1:2 TANPA BALIK</small>
            <strong style="color:#34d399;">${hit2RNoRetestCount} <span style="font-size:10px;opacity:0.85;">(${trackedCount > 0 ? ((hit2RNoRetestCount / trackedCount) * 100).toFixed(1) : '0.0'}%)</span></strong>
          </div>
          <div class="mfb-growth-card">
            <small>BALIK PASCA 1:1</small>
            <strong style="color:#fbbf24;">${retestAfter1RCount} <span style="font-size:10px;opacity:0.85;">(${trackedCount > 0 ? ((retestAfter1RCount / trackedCount) * 100).toFixed(1) : '0.0'}%)</span></strong>
          </div>
          <div class="mfb-growth-card">
            <small>LOSS MURNI (SL)</small>
            <strong style="color:#f87171;">${pureDirectLossCount} <span style="font-size:10px;opacity:0.85;">(${trackedCount > 0 ? ((pureDirectLossCount / trackedCount) * 100).toFixed(1) : '0.0'}%)</span></strong>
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
            <strong style="color:#34d399;">${longWon}/${longDecided} (${longPct}%)</strong>
          </div>
          <div class="mfb-stat-item">
            <small>Short Menang</small>
            <strong style="color:#38bdf8;">${shortWon}/${shortDecided} (${shortPct}%)</strong>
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
    } catch (err) {
      console.warn('[MyfxbookAnalytics]', err);
    }
  }

  window.__SYNC_ISOLATED_ANALYTICS__ = renderAllMyfxbookAnalytics;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(() => renderAllMyfxbookAnalytics(), 250));
  } else {
    setTimeout(() => renderAllMyfxbookAnalytics(), 250);
  }
})();
