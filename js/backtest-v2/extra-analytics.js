(function () {
  'use strict';

  const STORE_KEY = 'btv2_acct_cfg_v1';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const NEWS_META = [
    { key: 'NFP', short: 'NFP', title: '1. NFP (Non-Farm Payrolls)' },
    { key: 'CPI', short: 'CPI', title: '2. CPI (Inflasi y/y & m/m)' },
    { key: 'FOMC', short: 'FOMC', title: '3. Suku Bunga (FOMC / Fed)' }
  ];

  let lastTrades = [];
  let lastSummary = null;
  let bound = false;

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadCfg() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      const initBal = Number(raw.initBal);
      const pipVal = Number(raw.pipVal);
      return {
        initBal: Number.isFinite(initBal) && initBal > 0 ? initBal : 10000,
        pipVal: Number.isFinite(pipVal) && pipVal > 0 ? pipVal : 1
      };
    } catch (_) {
      return { initBal: 10000, pipVal: 1 };
    }
  }

  function saveCfg(initBal, pipVal) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ initBal, pipVal }));
    } catch (_) {}
  }

  function getCfgFromInputs() {
    const balEl = document.getElementById('v2InitBalance');
    const pipEl = document.getElementById('v2PipValue');
    const rawBal = Number(balEl?.value);
    const rawPip = Number(pipEl?.value);
    return {
      initBal: Number.isFinite(rawBal) && rawBal > 0 ? rawBal : 10000,
      pipVal: Number.isFinite(rawPip) && rawPip > 0 ? rawPip : 1
    };
  }

  function fmtMoney(val) {
    const n = Number(val) || 0;
    const sign = n < 0 ? '-' : '';
    return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function fmtSignedMoney(val) {
    const n = Number(val) || 0;
    const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
    return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function fmtSignedPip(val) {
    const n = Number(val) || 0;
    const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
    return `${sign}${Math.abs(n).toFixed(1)}`;
  }

  function fmtPct(val) {
    const n = Number(val) || 0;
    const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
    return `${sign}${Math.abs(n).toFixed(2)}%`;
  }

  function fmtPf(grossWin, grossLoss) {
    if (grossLoss > 0) return (grossWin / grossLoss).toFixed(2);
    if (grossWin > 0) return '99.90';
    return '0.00';
  }

  function fmtShortDateWib(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return '-';
    const d = new Date((n + 7 * 3600) * 1000);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }

  function fmtHoldDuration(avgSec) {
    if (!avgSec || !Number.isFinite(avgSec) || avgSec <= 0) return '-';
    const totalMins = Math.max(1, Math.round(avgSec / 60));
    const days = Math.floor(totalMins / 1440);
    const hours = Math.floor((totalMins % 1440) / 60);
    const mins = totalMins % 60;
    if (days >= 1) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours >= 1) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
  }

  function tfToSeconds(tf) {
    const s = String(tf || 'H4').toUpperCase();
    if (s === 'M1') return 60;
    if (s === 'M5') return 300;
    if (s === 'M15') return 900;
    if (s === 'M30') return 1800;
    if (s === 'H1') return 3600;
    if (s === 'H4') return 14400;
    if (s === 'D1') return 86400;
    return 14400;
  }

  function cls(val) {
    const n = Number(val) || 0;
    if (n > 0) return 'pos';
    if (n < 0) return 'neg';
    return '';
  }

  function detectCatKey(tr) {
    const c = String(tr.code || '').toUpperCase();
    if (c === 'NFP') return 'NFP';
    if (c === 'CPI') return 'CPI';
    if (c === 'FOMC' || c === 'BUNGA' || c === 'RATE' || c === 'FED' || c === 'FFR') return 'FOMC';
    const txt = String(tr.title || tr.event || '').toLowerCase();
    if (/non-farm|nonfarm|\bnfp\b/.test(txt)) return 'NFP';
    if (/\bcpi\b|inflasi/.test(txt)) return 'CPI';
    if (/fomc|federal funds|fed rate|interest rate|suku bunga|\bbunga\b|\bffr\b/.test(txt)) return 'FOMC';
    return 'OTHER';
  }

  function getEntrySec(tr) {
    return Number(tr.entryCloseTimeSec) || Number(tr.entryCandleTimeSec) || Number(tr.newsUtcSec) || 0;
  }

  function getExitSec(tr) {
    return Number(tr.exitCloseTimeSec) || Number(tr.exitTimeSec) || 0;
  }

  function computeStreaks(list) {
    let curW = 0, maxW = 0, curL = 0, maxL = 0;
    for (const tr of list) {
      if (tr.outcome === 'WIN') {
        curW++;
        if (curW > maxW) maxW = curW;
        curL = 0;
      } else if (tr.outcome === 'LOSS') {
        curL++;
        if (curL > maxL) maxL = curL;
        curW = 0;
      } else {
        curW = 0;
        curL = 0;
      }
    }
    return { maxW, maxL };
  }

  function calcPeriodPct(totalReturnRatio, spanDays, targetDays) {
    if (totalReturnRatio === 0) return 0;
    if (1 + totalReturnRatio <= 0) return -100;
    const pct = (Math.pow(1 + totalReturnRatio, targetDays / Math.max(1, spanDays)) - 1) * 100;
    if (!Number.isFinite(pct)) return totalReturnRatio > 0 ? 999.99 : -100;
    return pct;
  }

  function fmtWrSide(wins, total) {
    if (!total) return '-';
    return `${Math.round((wins / total) * 100)}% (${wins}/${total})`;
  }

  function render() {
    const host = document.getElementById('v2ExtraBody');
    if (!host) return;

    const { initBal, pipVal } = getCfgFromInputs();
    const closed = (lastTrades || [])
      .filter((t) => t && t.tradeStatus === 'EXECUTED' && ['WIN', 'BE', 'LOSS'].includes(t.outcome))
      .slice()
      .sort((a, b) => (getExitSec(a) || getEntrySec(a)) - (getExitSec(b) || getEntrySec(b)));

    if (!closed.length) {
      host.innerHTML = '<div class="v2x-empty">Belum ada transaksi tertutup untuk dihitung. Jalankan backtest terlebih dahulu.</div>';
      return;
    }

    const defaultTfSec = tfToSeconds(lastSummary?.timeframe);
    let totalPips = 0;
    let totalHoldSec = 0;
    let minSec = Infinity;
    let maxSec = 0;
    let buyTotal = 0, buyWins = 0, sellTotal = 0, sellWins = 0;
    let bestD = null, worstD = null, bestP = null, worstP = null;

    const groups = { NFP: [], CPI: [], FOMC: [] };

    for (const tr of closed) {
      const pips = Number(tr.pipsResult || 0);
      const dollar = pips * pipVal;
      const eSec = getEntrySec(tr);
      const xSec = getExitSec(tr);
      const dateLbl = fmtShortDateWib(xSec || eSec);
      const tfSec = tfToSeconds(tr.timeframe || lastSummary?.timeframe) || defaultTfSec;

      totalPips += pips;
      if (xSec > 0 && eSec > 0 && xSec >= eSec) {
        totalHoldSec += (xSec - eSec);
      } else {
        totalHoldSec += Math.max(0, Number(tr.durationBars || 0)) * tfSec;
      }

      if (eSec > 0 && eSec < minSec) minSec = eSec;
      if (xSec > 0 && xSec > maxSec) maxSec = xSec;
      else if (eSec > maxSec) maxSec = eSec;

      const side = String(tr.effectiveBias || '').toUpperCase();
      if (side === 'BUY') {
        buyTotal++;
        if (tr.outcome === 'WIN') buyWins++;
      } else if (side === 'SELL') {
        sellTotal++;
        if (tr.outcome === 'WIN') sellWins++;
      }

      if (!bestD || dollar > bestD.val) bestD = { val: dollar, date: dateLbl };
      if (!worstD || dollar < worstD.val) worstD = { val: dollar, date: dateLbl };
      if (!bestP || pips > bestP.val) bestP = { val: pips, date: dateLbl };
      if (!worstP || pips < worstP.val) worstP = { val: pips, date: dateLbl };

      const key = detectCatKey(tr);
      if (groups[key]) groups[key].push(tr);
    }

    const netDollar = totalPips * pipVal;
    const endBalance = initBal + netDollar;
    const totalReturnRatio = netDollar / initBal;
    const spanDays = (minSec < Infinity && maxSec > minSec) ? Math.max(1, (maxSec - minSec) / 86400) : 1;
    const dailyPct = calcPeriodPct(totalReturnRatio, spanDays, 1);
    const monthlyPct = calcPeriodPct(totalReturnRatio, spanDays, 30.4375);
    const yearlyPct = calcPeriodPct(totalReturnRatio, spanDays, 365.25);
    const avgHold = fmtHoldDuration(totalHoldSec / closed.length);
    const allStreaks = computeStreaks(closed);

    const catStats = NEWS_META.map((m) => {
      const list = groups[m.key];
      let wins = 0, losses = 0, be = 0;
      let grossWinD = 0, grossLossD = 0, netD = 0;
      let bTot = 0, bWin = 0, sTot = 0, sWin = 0;

      for (const tr of list) {
        const dollar = Number(tr.pipsResult || 0) * pipVal;
        netD += dollar;
        if (dollar > 0) grossWinD += dollar;
        else if (dollar < 0) grossLossD += Math.abs(dollar);

        if (tr.outcome === 'WIN') wins++;
        else if (tr.outcome === 'LOSS') losses++;
        else be++;

        const side = String(tr.effectiveBias || '').toUpperCase();
        if (side === 'BUY') {
          bTot++;
          if (tr.outcome === 'WIN') bWin++;
        } else if (side === 'SELL') {
          sTot++;
          if (tr.outcome === 'WIN') sWin++;
        }
      }

      const total = list.length;
      const winRate = total ? (wins / total) * 100 : 0;
      const lossRate = total ? (losses / total) * 100 : 0;
      const st = computeStreaks(list);

      return {
        ...m,
        total,
        wins,
        losses,
        be,
        winRate,
        lossRate,
        winPctBar: total ? (wins / total) * 100 : 0,
        lossPctBar: total ? (losses / total) * 100 : 0,
        netD,
        pf: fmtPf(grossWinD, grossLossD),
        buyWr: fmtWrSide(bWin, bTot),
        sellWr: fmtWrSide(sWin, sTot),
        maxW: st.maxW,
        maxL: st.maxL
      };
    });

    const bestNews = catStats
      .filter((x) => x.wins > 0)
      .sort((a, b) => (b.winRate - a.winRate) || (b.wins - a.wins) || (b.netD - a.netD))[0] || null;

    const worstNews = catStats
      .filter((x) => x.losses > 0)
      .sort((a, b) => (b.lossRate - a.lossRate) || (b.losses - a.losses) || (a.netD - b.netD))[0] || null;

    const hlHtml = `
      <div class="v2x-hl-grid">
        <div class="v2x-hl v2x-hl-win">
          <div class="v2x-hl-k">🏆 PALING SERING UNTUNG</div>
          <div class="v2x-hl-v pos">${bestNews ? `${esc(bestNews.short)} (${Math.round(bestNews.winRate)}% WR)` : 'Belum ada'}</div>
          <div class="v2x-hl-s">${bestNews ? `${bestNews.wins}x Untung / ${bestNews.losses}x Rugi (${fmtSignedMoney(bestNews.netD)})` : '0x Untung'}</div>
        </div>
        <div class="v2x-hl v2x-hl-loss">
          <div class="v2x-hl-k">💀 PALING SERING RUGI</div>
          <div class="v2x-hl-v neg">${worstNews ? `${esc(worstNews.short)} (${Math.round(worstNews.lossRate)}% Loss)` : 'Belum ada'}</div>
          <div class="v2x-hl-s">${worstNews ? `${worstNews.losses}x Rugi / ${worstNews.wins}x Untung (${fmtSignedMoney(worstNews.netD)})` : '0x Rugi'}</div>
        </div>
      </div>
    `;

    const newsCardsHtml = catStats.map((c) => `
      <div class="v2x-news-card">
        <div class="v2x-news-head">
          <div class="v2x-news-title">${esc(c.title)} <span class="v2x-muted">(${c.total}x)</span></div>
          <div class="v2x-news-badge ${cls(c.netD)}">${fmtSignedMoney(c.netD)}</div>
        </div>
        <div class="v2x-bar">
          <span class="v2x-bar-win" style="width:${c.winPctBar.toFixed(1)}%"></span>
          <span class="v2x-bar-loss" style="width:${c.lossPctBar.toFixed(1)}%"></span>
        </div>
        <div class="v2x-news-mid">
          <span class="pos">UNTUNG: ${c.wins}x (${Math.round(c.winRate)}%)</span>
          <span class="neg">RUGI: ${c.losses}x (${Math.round(c.lossRate)}%)</span>
          <span class="v2x-muted">PF: ${c.pf}</span>
          ${c.be > 0 ? `<span class="v2x-be">BE ${c.be}x</span>` : ''}
        </div>
        <div class="v2x-news-foot">
          <span>BUY WR: <b>${esc(c.buyWr)}</b> | SELL WR: <b>${esc(c.sellWr)}</b></span>
          <span>Win Beruntun: <b>${c.maxW}x</b> | Max Loss Beruntun: <b>${c.maxL}x</b></span>
        </div>
      </div>
    `).join('');

    const advHtml = `
      <div class="v2x-subhead">Statistik Lanjutan <span class="v2x-muted">(${closed.length} trade tertutup • rentang ${Math.round(spanDays)} hari • Total ${fmtPct(totalReturnRatio * 100)})</span></div>
      <div class="v2x-top3-grid">
        <div class="v2x-stat-box v2x-center">
          <div class="v2x-k">KENAIKAN HARIAN</div>
          <div class="v2x-v ${cls(dailyPct)}">${fmtPct(dailyPct)}</div>
        </div>
        <div class="v2x-stat-box v2x-center">
          <div class="v2x-k">KENAIKAN BULANAN</div>
          <div class="v2x-v ${cls(monthlyPct)}">${fmtPct(monthlyPct)}</div>
        </div>
        <div class="v2x-stat-box v2x-center">
          <div class="v2x-k">KENAIKAN TAHUNAN</div>
          <div class="v2x-v ${cls(yearlyPct)}">${fmtPct(yearlyPct)}</div>
        </div>
      </div>
      <div class="v2x-metrics-grid">
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Saldo Akhir</div>
          <div class="v2x-v-sm">${fmtMoney(endBalance)}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Rata-rata Durasi Hold</div>
          <div class="v2x-v-sm">${esc(avgHold)}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Kemenangan Beruntun</div>
          <div class="v2x-v-sm pos">${allStreaks.maxW}x</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Kekalahan Beruntun</div>
          <div class="v2x-v-sm neg">${allStreaks.maxL}x</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Posisi Long Menang</div>
          <div class="v2x-v-sm">${buyTotal ? `${buyWins}/${buyTotal} (${((buyWins / buyTotal) * 100).toFixed(1)}%)` : '0/0 (-)'}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Short Menang</div>
          <div class="v2x-v-sm">${sellTotal ? `${sellWins}/${sellTotal} (${((sellWins / sellTotal) * 100).toFixed(1)}%)` : '0/0 (-)'}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Trade Terbaik ($)</div>
          <div class="v2x-v-sm ${cls(bestD.val)}">(${esc(bestD.date)}) ${fmtSignedMoney(bestD.val)}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Transaksi Terburuk ($)</div>
          <div class="v2x-v-sm ${cls(worstD.val)}">(${esc(worstD.date)}) ${fmtSignedMoney(worstD.val)}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Trade Terbaik (Pip)</div>
          <div class="v2x-v-sm ${cls(bestP.val)}">(${esc(bestP.date)}) ${fmtSignedPip(bestP.val)}</div>
        </div>
        <div class="v2x-stat-box">
          <div class="v2x-k-sm">Trade Terburuk (Pip)</div>
          <div class="v2x-v-sm ${cls(worstP.val)}">(${esc(worstP.date)}) ${fmtSignedPip(worstP.val)}</div>
        </div>
      </div>
    `;

    host.innerHTML = hlHtml + `<div class="v2x-news-list">${newsCardsHtml}</div>` + advHtml;
  }

  function bindInputs() {
    if (bound) return;
    const balEl = document.getElementById('v2InitBalance');
    const pipEl = document.getElementById('v2PipValue');
    if (!balEl || !pipEl) return;
    bound = true;

    const cfg = loadCfg();
    balEl.value = String(cfg.initBal);
    pipEl.value = String(cfg.pipVal);

    const onChange = () => {
      const next = getCfgFromInputs();
      saveCfg(next.initBal, next.pipVal);
      if (lastTrades.length) render();
    };
    balEl.addEventListener('input', onChange);
    pipEl.addEventListener('input', onChange);
    balEl.addEventListener('change', onChange);
    pipEl.addEventListener('change', onChange);
  }

  window.renderV2ExtraAnalytics = function (trades, summary) {
    bindInputs();
    lastTrades = Array.isArray(trades) ? trades : [];
    lastSummary = summary || null;
    render();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindInputs);
  } else {
    bindInputs();
  }
})();
