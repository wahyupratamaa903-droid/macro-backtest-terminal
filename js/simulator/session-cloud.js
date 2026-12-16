(function () {
  const SESSIONS_STORAGE_KEY = 'xau_replay_isolated_sessions_v1';

  // === ISOLATED /api/db-journal ROUTER (CEGAH KEBOCORAN JURNAL GLOBAL ANTAR SESI) ===
  const prevFetchForJournal = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    const method = (init && init.method ? init.method : 'GET').toUpperCase();
    if (url.includes('/api/db-journal')) {
      try {
        const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
        const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
        const list = rawList ? JSON.parse(rawList) : [];
        const activeSes = list.find((s) => s.id === activeId) || list[0];
        if (method === 'GET') {
          const trades = activeSes && Array.isArray(activeSes.closedTrades) ? activeSes.closedTrades : [];
          return new Response(JSON.stringify({ ok: true, trades, journal: trades, data: trades }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        if (method === 'POST' && activeSes) {
          const body = init && init.body ? JSON.parse(init.body) : {};
          const incoming = Array.isArray(body.trades) ? body.trades
            : (Array.isArray(body.journal) ? body.journal : null);
          if (incoming) {
            activeSes.closedTrades = incoming;
            activeSes.updatedAt = new Date().toISOString();
            localStorage.setItem('xau_replay_isolated_sessions_v1', JSON.stringify(list));
          }
          return new Response(JSON.stringify({ ok: true, storage: 'session-isolated' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
      } catch (_) {}
    }
    return prevFetchForJournal(input, init);
  };

  const ACTIVE_SESSION_KEY = 'xau_replay_active_session_id_v1';

  let sessionsStore = [];
  let activeSessionId = null;
  let isSharedReadOnly = false;
  let sharedSessionSnapshot = null;
  let cloudSaveTimer = null;
  let editingSessionId = null;
  let isApplyingSession = false;
  let hasHydratedActiveSession = false;

  function genSessionId() {
    return 'ses_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function bridgeGet() {
    return window.__XAU_SIM_BRIDGE__ ? window.__XAU_SIM_BRIDGE__.getState() : {
      balance: 10000, initialBalance: 10000, closedTrades: [], openPositions: [],
      appliedStartIso: '2020-01-01', appliedEndIso: '2020-12-31', currentIndex: 0, rangeStartCursor: 0
    };
  }

  function bridgeApply(ses, jumpToStart = false) {
    if (!window.__XAU_SIM_BRIDGE__ || !ses) return;
    isApplyingSession = true;
    try {
      window.__XAU_SIM_BRIDGE__.applyState(ses, jumpToStart);
      const trades = Array.isArray(ses.closedTrades) ? ses.closedTrades : [];
      document.querySelectorAll('span, div, button').forEach((el) => {
        if (el.children.length === 0 && /Tersimpan\s*\(\d+\s*Trade\)/i.test(el.textContent || '')) {
          el.textContent = el.textContent.replace(/Tersimpan\s*\(\d+\s*Trade\)/i, `Tersimpan (${trades.length} Trade)`);
        }
      });
    } finally {
      setTimeout(() => {
        isApplyingSession = false;
        hasHydratedActiveSession = true;
      }, 180);
    }
  }

  // Ekstrak tanggal YYYY-MM-DD dari field waktu trade untuk mendeteksi kebocoran antar sesi
  function extractTradeIsoDate(tr) {
    if (!tr || typeof tr !== 'object') return null;
    const raw = tr.entryTime ?? tr.openTime ?? tr.exitTime ?? tr.closeTime ?? tr.time ?? tr.timestamp ?? '';
    if (typeof raw === 'number') {
      const ms = raw > 1e11 ? raw : raw * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    }
    const str = String(raw).trim();
    const m = str.match(/(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    if (/^\d+$/.test(str)) {
      const num = Number(str);
      const ms = num > 1e11 ? num : num * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    }
    return null;
  }

  function computeRangeFromPreset(preset) {
    const curState = bridgeGet();
    const baseStart = /^\d{4}-\d{2}-\d{2}$/.test(curState.appliedStartIso) ? curState.appliedStartIso : '2020-01-01';

    if (preset === 'custom') {
      const s = document.getElementById('sessionCustomStartInput').value || '2021-01-01';
      const e = document.getElementById('sessionCustomEndInput').value || '2021-12-31';
      return s <= e ? { startIso: s, endIso: e } : { startIso: e, endIso: s };
    }
    if (preset === 'all') {
      return { startIso: '2007-01-01', endIso: '2026-12-31' };
    }

    const startDt = new Date(`${baseStart}T00:00:00Z`);
    const endDt = new Date(startDt.getTime());
    if (preset === '3m') endDt.setUTCMonth(endDt.getUTCMonth() + 3);
    else if (preset === '6m') endDt.setUTCMonth(endDt.getUTCMonth() + 6);
    else if (preset === '2y') endDt.setUTCFullYear(endDt.getUTCFullYear() + 2);
    else if (preset === '3y') endDt.setUTCFullYear(endDt.getUTCFullYear() + 3);
    else if (preset === '5y') endDt.setUTCFullYear(endDt.getUTCFullYear() + 5);
    else endDt.setUTCFullYear(endDt.getUTCFullYear() + 1);

    endDt.setUTCDate(endDt.getUTCDate() - 1);
    const maxCap = new Date('2026-12-31T00:00:00Z');
    const finalEnd = endDt > maxCap ? maxCap : endDt;
    return {
      startIso: baseStart,
      endIso: finalEnd.toISOString().slice(0, 10)
    };
  }

  function formatRangePresetLabel(preset) {
    const map = {
      '3m': '3 bulan', '6m': '6 bulan', '1y': '1 tahun',
      '2y': '2 tahun', '3y': '3 tahun', '5y': '5 tahun',
      'all': 'Semua data', 'custom': 'Kustom'
    };
    return map[preset] || '1 tahun';
  }

  function computeSessionMetrics(ses) {
    const trades = Array.isArray(ses.closedTrades) ? ses.closedTrades : [];
    const initBal = Number(ses.initialBalance) || 10000;
    const curBal = Number(ses.balance) || initBal;
    const netPnl = curBal - initBal;
    const netPct = initBal > 0 ? (netPnl / initBal) * 100 : 0;
    const wins = trades.filter((t) => Number(t.pnl ?? t.profit ?? 0) > 0);
    const losses = trades.filter((t) => Number(t.pnl ?? t.profit ?? 0) < 0);
    const grossWin = wins.reduce((s, t) => s + Number(t.pnl ?? t.profit ?? 0), 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + Number(t.pnl ?? t.profit ?? 0), 0));
    const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
    const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? 99.9 : 0);

    let peak = initBal;
    let maxDd = 0;
    let running = initBal;
    for (const t of trades) {
      running += Number(t.pnl ?? t.profit ?? 0);
      if (running > peak) peak = running;
      const dd = peak > 0 ? ((peak - running) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }

    return {
      totalTrades: trades.length,
      winRate: winRate.toFixed(1),
      netPnl,
      netPct: netPct.toFixed(2),
      profitFactor: profitFactor.toFixed(2),
      maxDd: maxDd.toFixed(2)
    };
  }

  function persistAllSessionsLocal() {
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessionsStore));
      if (activeSessionId) localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionId);
    } catch (_) {}
  }

  function captureCurrentStateIntoActiveSession(syncCloud = true, forceCapture = false) {
    if (isSharedReadOnly || !activeSessionId || isApplyingSession) return null;
    if (!hasHydratedActiveSession && !forceCapture) return null;

    const ses = sessionsStore.find((s) => s.id === activeSessionId);
    if (!ses) return null;

    const live = bridgeGet();
    ses.initialBalance = live.initialBalance;
    ses.balance = live.balance;
    ses.closedTrades = live.closedTrades;
    ses.openPositions = live.openPositions;
    ses.appliedStartIso = live.appliedStartIso;
    ses.appliedEndIso = live.appliedEndIso;
    ses.currentIndex = live.currentIndex;
    ses.rangeStartCursor = live.rangeStartCursor;
    ses.updatedAt = new Date().toISOString();

    persistAllSessionsLocal();
    if (syncCloud) scheduleCloudAutoSave(ses);
    renderSessionSelectorUI();
    return ses;
  }

  function scheduleCloudAutoSave(sessionObj) {
    if (!sessionObj || isSharedReadOnly) return;
    const statusEl = document.getElementById('cloudSyncStatus');
    if (statusEl) statusEl.textContent = '⏳ Menyimpan...';

    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(async () => {
      try {
        const res = await fetch('/api/replay-sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: sessionObj })
        });
        const data = await res.json();
        const hhmm = new Intl.DateTimeFormat('id-ID', {
          timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit'
        }).format(new Date());
        if (statusEl) {
          statusEl.textContent = (data.storage === 'supabase' || (data.storage === 'supabase' || data.storage === 'neon-postgres'))
            ? `☁️ Tersimpan (${hhmm} WIB)`
            : `💾 Lokal (${hhmm} WIB)`;
        }
      } catch (_) {
        if (statusEl) statusEl.textContent = '💾 Lokal (Offline)';
      }
    }, 650);
  }

  function renderSessionSelectorUI() {
    const sel = document.getElementById('strategySessionSelect');
    const noteEl = document.getElementById('sessionNoteDisplay');
    if (!sel) return;

    const list = isSharedReadOnly && sharedSessionSnapshot ? [sharedSessionSnapshot] : sessionsStore;
    sel.innerHTML = list.map((s) => {
      const bal = Number(s.balance ?? s.initialBalance ?? 100000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const cnt = Array.isArray(s.closedTrades) ? s.closedTrades.length : 0;
      const lev = s.leverage || 500;
      return `<option value="${s.id}">${s.name} • $${bal} • 1:${lev} (${cnt} Trade)</option>`;
    }).join('');

    if (activeSessionId) sel.value = activeSessionId;

    const current = list.find((s) => s.id === activeSessionId) || list[0];
    if (noteEl && current) {
      const lev = current.leverage || 500;
      const rangeLbl = current.appliedStartIso && current.appliedEndIso
        ? `${current.appliedStartIso} s/d ${current.appliedEndIso}`
        : formatRangePresetLabel(current.rangePreset || '1y');
      noteEl.textContent = `${rangeLbl} • 1:${lev}`;
    }
  }

  if (typeof renderReplayState === 'function') {
    const origRender = renderReplayState;
    window.renderReplayState = renderReplayState = function () {
      const res = origRender.apply(this, arguments);
      if (!isSharedReadOnly && activeSessionId && !isApplyingSession && hasHydratedActiveSession) {
        captureCurrentStateIntoActiveSession(false, false);
      }
      return res;
    };
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = btn.id || '';
    const label = (btn.textContent || '').trim();

    if (isSharedReadOnly && (id === 'buyBtn' || id === 'sellBtn' || id === 'closeAllBtn' || id === 'beAllBtn')) {
      e.stopImmediatePropagation();
      e.preventDefault();
      if (typeof showToast === 'function') {
        showToast('📊 Mode Evaluasi Read-Only: klik "Salin ke Sesi Saya" untuk mulai trading.', true);
      }
      return;
    }

    if (!isSharedReadOnly && (id === 'buyBtn' || id === 'sellBtn')) {
      const ses = sessionsStore.find((s) => s.id === activeSessionId);
      const lev = Number(ses?.leverage) || 500;
      const lotInput = document.getElementById('lotSizeInput') || document.getElementById('lotInput');
      const lot = lotInput ? (parseFloat(String(lotInput.value).replace(',', '.')) || 0.1) : 0.1;
      const curPx = (typeof allCandles !== 'undefined' && allCandles.length && typeof currentIndex !== 'undefined')
        ? Number(allCandles[Math.min(currentIndex, allCandles.length - 1)]?.close || 2000)
        : 2000;
      const requiredMargin = (lot * 100 * curPx) / lev;
      const freeBalance = bridgeGet().balance;
      if (requiredMargin > freeBalance) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (typeof showToast === 'function') {
          showToast(`⚠️ Margin tidak cukup (Butuh $${requiredMargin.toFixed(2)} pada Leverage 1:${lev})`, true);
        }
        return;
      }
    }

    if (!isSharedReadOnly && /buy|sell|close|tutup|be|hapus jurnal/i.test(id + ' ' + label)) {
      setTimeout(() => captureCurrentStateIntoActiveSession(true, true), 160);
    }
  }, true);

  document.getElementById('strategySessionSelect').addEventListener('change', (e) => {
    if (isSharedReadOnly) return;
    const chosenId = e.target.value;
    if (!chosenId || chosenId === activeSessionId) return;

    captureCurrentStateIntoActiveSession(true, false);

    hasHydratedActiveSession = false;
    activeSessionId = chosenId;
    persistAllSessionsLocal();
    const target = sessionsStore.find((s) => s.id === activeSessionId);
    if (target) {
      bridgeApply(target, false);
      renderSessionSelectorUI();
      if (typeof showToast === 'function') {
        const cnt = Array.isArray(target.closedTrades) ? target.closedTrades.length : 0;
        showToast(`🗂️ Sesi: ${target.name} • $${Number(target.balance).toLocaleString('en-US', { minimumFractionDigits: 2 })} (${cnt} Trade)`);
      }
    }
  });

  document.getElementById('sessionRangePresetSelect').onchange = (e) => {
    document.getElementById('customDateRangeRow').classList.toggle('show', e.target.value === 'custom');
  };

  document.getElementById('sessionInitBalSelect').onchange = (e) => {
    document.getElementById('customBalWrap').style.display = e.target.value === 'custom' ? 'block' : 'none';
  };

  document.getElementById('sessionNameInput').oninput = (e) => {
    e.target.classList.remove('invalid');
  };

  function closeSessionFormModal() {
    document.getElementById('sessionFormModal').classList.remove('open');
  }

  document.getElementById('newSessionBtn').onclick = () => {
    editingSessionId = null;
    document.getElementById('sessionFormTitle').textContent = 'Buat backtest';
    document.getElementById('saveSessionFormBtn').textContent = 'Buat backtest';
    const nameEl = document.getElementById('sessionNameInput');
    nameEl.value = '';
    nameEl.classList.remove('invalid');
    document.getElementById('sessionRangePresetSelect').value = '1y';
    document.getElementById('customDateRangeRow').classList.remove('show');
    document.getElementById('sessionInitBalField').style.display = 'block';
    document.getElementById('sessionInitBalSelect').value = '100000';
    document.getElementById('customBalWrap').style.display = 'none';
    document.getElementById('sessionLeverageSelect').value = '500';
    document.getElementById('sessionFormModal').classList.add('open');
    setTimeout(() => nameEl.focus(), 60);
  };

  document.getElementById('editSessionBtn').onclick = () => {
    const cur = sessionsStore.find((s) => s.id === activeSessionId);
    if (!cur) return;
    editingSessionId = cur.id;
    document.getElementById('sessionFormTitle').textContent = 'Edit backtest';
    document.getElementById('saveSessionFormBtn').textContent = 'Simpan';
    const nameEl = document.getElementById('sessionNameInput');
    nameEl.value = cur.name;
    nameEl.classList.remove('invalid');
    document.getElementById('sessionRangePresetSelect').value = cur.rangePreset || 'custom';
    document.getElementById('customDateRangeRow').classList.toggle('show', (cur.rangePreset || 'custom') === 'custom');
    if (cur.appliedStartIso) document.getElementById('sessionCustomStartInput').value = cur.appliedStartIso;
    if (cur.appliedEndIso) document.getElementById('sessionCustomEndInput').value = cur.appliedEndIso;
    document.getElementById('sessionInitBalField').style.display = 'none';
    document.getElementById('sessionLeverageSelect').value = String(cur.leverage || 500);
    document.getElementById('sessionFormModal').classList.add('open');
  };

  document.getElementById('cancelSessionFormBtn').onclick = closeSessionFormModal;
  document.getElementById('closeSessionFormX').onclick = closeSessionFormModal;

  document.getElementById('saveSessionFormBtn').onclick = () => {
    const nameEl = document.getElementById('sessionNameInput');
    const name = nameEl.value.trim();
    if (!name) {
      nameEl.classList.add('invalid');
      nameEl.focus();
      if (typeof showToast === 'function') showToast('Nama backtest wajib diisi.', true);
      return;
    }

    const rangePreset = document.getElementById('sessionRangePresetSelect').value;
    const { startIso, endIso } = computeRangeFromPreset(rangePreset);
    const leverage = Number(document.getElementById('sessionLeverageSelect').value) || 500;

    if (editingSessionId) {
      const target = sessionsStore.find((s) => s.id === editingSessionId);
      if (target) {
        target.name = name;
        target.rangePreset = rangePreset;
        target.leverage = leverage;
        target.appliedStartIso = startIso;
        target.appliedEndIso = endIso;
        target.updatedAt = new Date().toISOString();
        persistAllSessionsLocal();
        scheduleCloudAutoSave(target);
        bridgeApply(target, true);
        renderSessionSelectorUI();
      }
      closeSessionFormModal();
      if (typeof showToast === 'function') showToast('✅ Pengaturan backtest diperbarui!');
      return;
    }

    captureCurrentStateIntoActiveSession(true, false);

    const balChoice = document.getElementById('sessionInitBalSelect').value;
    const initBal = balChoice === 'custom'
      ? Math.max(100, Number(document.getElementById('sessionInitBalInput').value) || 10000)
      : (Number(balChoice) || 100000);

    const newSes = {
      id: genSessionId(),
      name,
      rangePreset,
      leverage,
      initialBalance: initBal,
      balance: initBal,
      appliedStartIso: startIso,
      appliedEndIso: endIso,
      currentIndex: 0,
      rangeStartCursor: 0,
      openPositions: [],
      closedTrades: [],
      updatedAt: new Date().toISOString()
    };

    hasHydratedActiveSession = false;
    sessionsStore.unshift(newSes);
    activeSessionId = newSes.id;
    persistAllSessionsLocal();
    bridgeApply(newSes, true);

    setTimeout(() => {
      const syncedLive = bridgeGet();
      newSes.currentIndex = syncedLive.currentIndex;
      newSes.rangeStartCursor = syncedLive.rangeStartCursor;
      persistAllSessionsLocal();
      scheduleCloudAutoSave(newSes);
      renderSessionSelectorUI();
    }, 200);

    closeSessionFormModal();
    if (typeof showToast === 'function') {
      showToast(`✅ Backtest "${newSes.name}" dibuat (${startIso} s/d ${endIso})`);
    }
  };

  document.getElementById('deleteSessionBtn').onclick = async () => {
    if (sessionsStore.length <= 1) {
      if (typeof showToast === 'function') showToast('Minimal harus ada 1 sesi aktif.', true);
      return;
    }
    const cur = sessionsStore.find((s) => s.id === activeSessionId);
    if (!cur) return;
    hasHydratedActiveSession = false;
    sessionsStore = sessionsStore.filter((s) => s.id !== cur.id);
    activeSessionId = sessionsStore[0].id;
    persistAllSessionsLocal();
    bridgeApply(sessionsStore[0], false);
    renderSessionSelectorUI();
    try { await fetch(`/api/replay-sessions?id=${encodeURIComponent(cur.id)}`, { method: 'DELETE' }); } catch (_) {}
    if (typeof showToast === 'function') showToast(`🗑️ Sesi "${cur.name}" dihapus.`);
  };

  document.getElementById('shareSessionBtn').onclick = async () => {
    const ses = isSharedReadOnly ? sharedSessionSnapshot : captureCurrentStateIntoActiveSession(true, false);
    if (!ses) return;

    try {
      await fetch('/api/replay-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: ses })
      });
    } catch (_) {}

    const metrics = computeSessionMetrics(ses);
    const shareUrl = `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(ses.id)}`;

    document.getElementById('shareCardHeaderInfo').innerHTML = `
      <strong>${ses.name}</strong> • Leverage <code>1:${ses.leverage || 500}</code> • <code>${ses.appliedStartIso || ''} s/d ${ses.appliedEndIso || ''}</code>
    `;

    const pnlColor = metrics.netPnl >= 0 ? '#34d399' : '#f87171';
    document.getElementById('shareReportGrid').innerHTML = `
      <div class="share-stat-cell"><span>SALDO AKHIR</span><strong>$${Number(ses.balance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
      <div class="share-stat-cell"><span>NET PROFIT / LOSS</span><strong style="color:${pnlColor};">${metrics.netPnl >= 0 ? '+' : ''}$${metrics.netPnl.toFixed(2)} (${metrics.netPct}%)</strong></div>
      <div class="share-stat-cell"><span>WIN RATE (${metrics.totalTrades} TRADE)</span><strong>${metrics.winRate}%</strong></div>
      <div class="share-stat-cell"><span>PROFIT FACTOR / MAX DD</span><strong>${metrics.profitFactor} / ${metrics.maxDd}%</strong></div>
    `;

    document.getElementById('shareUrlInput').value = shareUrl;
    document.getElementById('shareSessionModal').classList.add('open');
  };

  document.getElementById('closeShareModalBtn').onclick = () => {
    document.getElementById('shareSessionModal').classList.remove('open');
  };

  document.getElementById('copyShareUrlBtn').onclick = async () => {
    const url = document.getElementById('shareUrlInput').value;
    try {
      await navigator.clipboard.writeText(url);
      if (typeof showToast === 'function') showToast('📋 Tautan evaluasi sesi berhasil disalin!');
    } catch (_) {
      document.getElementById('shareUrlInput').select();
      document.execCommand('copy');
      if (typeof showToast === 'function') showToast('📋 Tautan disalin!');
    }
  };

  document.getElementById('nativeShareBtn').onclick = async () => {
    const url = document.getElementById('shareUrlInput').value;
    const ses = sessionsStore.find((s) => s.id === activeSessionId) || sharedSessionSnapshot;
    const metrics = ses ? computeSessionMetrics(ses) : { netPct: '0', winRate: '0', totalTrades: 0 };
    const text = `Evaluasi Backtest XAUUSD — ${ses?.name || 'Sesi Replay'}\nNet PnL: ${metrics.netPct}% | Win Rate: ${metrics.winRate}% (${metrics.totalTrades} trade)\nLihat grafik & jurnal lengkap:`;

    if (navigator.share) {
      try {
        await navigator.share({ title: ses?.name || 'Evaluasi Backtest XAUUSD', text, url });
        return;
      } catch (_) {}
    }
    document.getElementById('copyShareUrlBtn').click();
  };

  document.getElementById('cloneSharedSessionBtn').onclick = () => {
    if (!sharedSessionSnapshot) return;
    const cloned = {
      ...JSON.parse(JSON.stringify(sharedSessionSnapshot)),
      id: genSessionId(),
      name: `${sharedSessionSnapshot.name} (Salinan)`,
      updatedAt: new Date().toISOString()
    };
    hasHydratedActiveSession = false;
    sessionsStore.unshift(cloned);
    activeSessionId = cloned.id;
    isSharedReadOnly = false;
    persistAllSessionsLocal();
    scheduleCloudAutoSave(cloned);
    window.history.replaceState({}, '', window.location.pathname);
    document.getElementById('shareReadonlyBanner').classList.remove('active');
    ['newSessionBtn', 'editSessionBtn', 'deleteSessionBtn'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'inline-flex';
    });
    bridgeApply(cloned, false);
    renderSessionSelectorUI();
    if (typeof showToast === 'function') showToast('📥 Sesi berhasil disalin ke akun Anda!');
  };

  async function initSessionIsolation() {
    hasHydratedActiveSession = false;
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');

    try {
      const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
      if (raw) sessionsStore = JSON.parse(raw);
      activeSessionId = localStorage.getItem(ACTIVE_SESSION_KEY);
    } catch (_) {}

    if (shareId) {
      try {
        const res = await fetch(`/api/replay-sessions?id=${encodeURIComponent(shareId)}`);
        const data = await res.json();
        if (data.ok && data.session) {
          isSharedReadOnly = true;
          sharedSessionSnapshot = data.session;
          activeSessionId = data.session.id;
          const metrics = computeSessionMetrics(data.session);
          document.getElementById('shareReadonlyBanner').classList.add('active');
          document.getElementById('shareReadonlySubtitle').textContent =
            `${data.session.name} • Saldo: $${Number(data.session.balance).toFixed(2)} (${metrics.netPct}%) • Win Rate: ${metrics.winRate}%`;
          ['newSessionBtn', 'editSessionBtn', 'deleteSessionBtn'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
          });
          setTimeout(() => { bridgeApply(data.session, false); renderSessionSelectorUI(); }, 500);
          return;
        }
      } catch (_) {}
    }

    try {
      const res = await fetch('/api/replay-sessions');
      const data = await res.json();
      if (data.ok && Array.isArray(data.sessions) && data.sessions.length) {
        const merged = new Map();
        sessionsStore.forEach((s) => merged.set(s.id, s));
        data.sessions.forEach((remote) => {
          const local = merged.get(remote.id);
          if (!local || new Date(remote.updatedAt || 0) >= new Date(local.updatedAt || 0)) {
            merged.set(remote.id, remote);
          }
        });
        sessionsStore = Array.from(merged.values()).sort(
          (a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)
        );
      }
    } catch (_) {}

    if (!sessionsStore.length) {
      const live = bridgeGet();
      const initialSes = {
        id: genSessionId(),
        name: 'Sesi 1 • Strategi Utama',
        rangePreset: '1y',
        leverage: 500,
        initialBalance: live.initialBalance,
        balance: live.balance,
        appliedStartIso: live.appliedStartIso,
        appliedEndIso: live.appliedEndIso,
        currentIndex: live.currentIndex,
        rangeStartCursor: live.rangeStartCursor,
        openPositions: live.openPositions,
        closedTrades: live.closedTrades,
        updatedAt: new Date().toISOString()
      };
      sessionsStore = [initialSes];
      activeSessionId = initialSes.id;
      persistAllSessionsLocal();
      scheduleCloudAutoSave(initialSes);
    }

    if (!activeSessionId || !sessionsStore.some((s) => s.id === activeSessionId)) {
      activeSessionId = sessionsStore[0].id;
    }


  function getTradeYear(tr) {
    if (!tr || typeof tr !== 'object') return null;
    const raw = tr.entryTime ?? tr.openTime ?? tr.exitTime ?? tr.closeTime ?? tr.time ?? tr.timestamp ?? '';
    if (typeof raw === 'number') {
      const ms = raw > 1e11 ? raw : raw * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
    }
    const str = String(raw).trim();
    const m = str.match(/\b(20\d{2})-\d{2}-\d{2}/);
    if (m) return Number(m[1]);
    if (/^\d+$/.test(str)) {
      const num = Number(str);
      const ms = num > 1e11 ? num : num * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
    }
    return null;
  }

  function inferTargetYearForSession(ses) {
    const nameMatch = String(ses.name || '').match(/\b(20\d{2})\b/);
    if (nameMatch) return Number(nameMatch[1]);
    if (ses.appliedStartIso && ses.appliedEndIso && ses.appliedStartIso.slice(0, 4) === ses.appliedEndIso.slice(0, 4)) {
      const yr = Number(ses.appliedStartIso.slice(0, 4));
      if (yr !== 2020) return yr;
    }
    return null;
  }

  function cleanLeakedTradesBySessionYear(list) {
    if (!Array.isArray(list) || !list.length) return { sessions: list, changed: false };
    try {
      if (!localStorage.getItem('xau_replay_sessions_backup_preclean_v1')) {
        localStorage.setItem('xau_replay_sessions_backup_preclean_v1', JSON.stringify(list));
      }
    } catch (_) {}

    let changed = false;
    const updated = list.map((ses) => {
      const trades = Array.isArray(ses.closedTrades) ? ses.closedTrades : [];
      const targetYear = inferTargetYearForSession(ses);
      let nextSes = { ...ses };

      // Selaraskan rentang tanggal sesi jika namanya mengandung tahun spesifik (mis. "2026", "2022", "2021")
      if (targetYear && nextSes.appliedStartIso === '2020-01-01' && targetYear !== 2020) {
        nextSes.appliedStartIso = `${targetYear}-01-01`;
        nextSes.appliedEndIso = `${targetYear}-12-31`;
        changed = true;
      }

      if (!trades.length) return nextSes;

      // 1. Deduplikasi transaksi kembar di dalam sesi yang sama
      const seenKeys = new Set();
      const deduped = [];
      for (const tr of trades) {
        const key = `${tr.entryTime ?? tr.time ?? ''}|${tr.type ?? tr.side ?? ''}|${tr.entryPrice ?? tr.entry ?? ''}|${tr.exitPrice ?? tr.exit ?? ''}|${tr.pnl ?? tr.profit ?? 0}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          deduped.push(tr);
        }
      }

      // 2. Jika sesi punya tahun spesifik (mis. 2022 atau 2021), buang trade tahun lain yang bocor (mis. 2026)
      const filtered = targetYear
        ? deduped.filter((tr) => {
            const ty = getTradeYear(tr);
            return !ty || ty === targetYear;
          })
        : deduped;

      if (filtered.length !== trades.length) {
        changed = true;
        const initBal = Number(nextSes.initialBalance) || 10000;
        const netPnl = filtered.reduce((acc, t) => acc + (Number(t.pnl ?? t.profit ?? 0) || 0), 0);
        nextSes.closedTrades = filtered;
        nextSes.balance = initBal + netPnl;
        nextSes.updatedAt = new Date().toISOString();
      }
      return nextSes;
    });

    return { sessions: updated, changed };
  }

    const cleanRes = cleanLeakedTradesBySessionYear(sessionsStore);
    sessionsStore = cleanRes.sessions;
    if (cleanRes.changed) {
      persistAllSessionsLocal();
      sessionsStore.forEach((s) => scheduleCloudAutoSave(s));
    }
    const activeObj = sessionsStore.find((s) => s.id === activeSessionId);
    renderSessionSelectorUI();
    if (activeObj) scheduleCloudAutoSave(activeObj);
    setTimeout(() => {
      bridgeApply(activeObj, false);
      renderSessionSelectorUI();
      if (typeof applySelectedDateRange === 'function') {
        try { applySelectedDateRange(false); } catch (_) {}
      }
    }, 1100);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSessionIsolation);
  } else {
    initSessionIsolation();
  }
})();


// === PERIOD RANGE PERSISTENCE LOCK V2 (PER-SESSION + ANTI-OVERWRITE) ===
(function () {
  const LOCK_STORAGE_KEY = 'xau_session_period_lock_v1';
  let isEnforcingPeriod = false;
  let lastUserPeriodInteractTs = 0;

  function readPeriodLocks() {
    try {
      const raw = localStorage.getItem(LOCK_STORAGE_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function writePeriodLock(sessionId, patch) {
    if (!sessionId) return;
    try {
      const all = readPeriodLocks();
      all[sessionId] = { ...(all[sessionId] || {}), ...patch, updatedAt: Date.now() };
      localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  function getActiveSessionInfo() {
    try {
      const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
      const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
      const list = rawList ? JSON.parse(rawList) : [];
      const ses = Array.isArray(list) ? list.find((s) => s.id === activeId) : null;
      return { activeId, list, ses };
    } catch (_) {
      return { activeId: null, list: [], ses: null };
    }
  }

  function findPeriodControls() {
    let periodCard = null;
    const allEls = document.querySelectorAll('.card, section, div');
    for (const el of allEls) {
      const txt = el.textContent || '';
      if (txt.includes('RENTANG PERIODE') && el.querySelector('select')) {
        if (!periodCard || txt.length < (periodCard.textContent || '').length) {
          periodCard = el;
        }
      }
    }

    let periodSelect = periodCard ? periodCard.querySelector('select') : null;
    if (!periodSelect) {
      const selects = document.querySelectorAll('select');
      for (const sel of selects) {
        for (const opt of sel.options) {
          if (/\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}/.test(opt.textContent || '') ||
              /\d{4}-\d{2}-\d{2}/.test(opt.value || '')) {
            periodSelect = sel;
            periodCard = sel.closest('.card') || sel.parentElement;
            break;
          }
        }
        if (periodSelect) break;
      }
    }

    const dateInputs = periodCard
      ? Array.from(periodCard.querySelectorAll('input[type="date"], input[id*="date" i], input[id*="start" i], input[id*="end" i]'))
      : [];

    const applyBtn = periodCard
      ? Array.from(periodCard.querySelectorAll('button')).find((b) => /terapkan|apply|muat|load|filter/i.test(b.textContent || ''))
      : null;

    return { periodCard, periodSelect, dateInputs, applyBtn };
  }

  function captureUserPeriodSelection() {
    if (isEnforcingPeriod) return;
    const { periodSelect, dateInputs } = findPeriodControls();
    if (!periodSelect || periodSelect.options.length === 0) return;

    const { activeId, list, ses } = getActiveSessionInfo();
    if (!activeId) return;

    const opt = periodSelect.options[periodSelect.selectedIndex];
    const value = periodSelect.value;
    const label = opt ? opt.textContent.trim() : '';
    const savedInputs = dateInputs.map((inp, idx) => ({
      idx,
      id: inp.id || '',
      name: inp.name || '',
      value: inp.value || ''
    }));

    writePeriodLock(activeId, { value, label, savedInputs });

    if (ses && Array.isArray(list)) {
      ses.savedPeriodValue = value;
      ses.savedPeriodLabel = label;
      ses.savedDateInputs = savedInputs;
      try {
        localStorage.setItem('xau_replay_isolated_sessions_v1', JSON.stringify(list));
      } catch (_) {}
    }
  }

  function bindPeriodListeners() {
    const { periodSelect, dateInputs, applyBtn } = findPeriodControls();
    if (periodSelect && !periodSelect.__periodLockV2Bound) {
      periodSelect.__periodLockV2Bound = true;

      const markUser = () => { lastUserPeriodInteractTs = Date.now(); };
      periodSelect.addEventListener('pointerdown', markUser, true);
      periodSelect.addEventListener('touchstart', markUser, true);
      periodSelect.addEventListener('keydown', markUser, true);

      periodSelect.addEventListener('change', function (ev) {
        if (isEnforcingPeriod) return;
        if (ev.isTrusted || (Date.now() - lastUserPeriodInteractTs < 3000)) {
          captureUserPeriodSelection();
        }
      });

      if (window.MutationObserver) {
        const obs = new MutationObserver(() => {
          if (!isEnforcingPeriod) {
            setTimeout(enforceLockedPeriod, 60);
          }
        });
        obs.observe(periodSelect, { childList: true });
      }
    }

    for (const inp of dateInputs) {
      if (!inp.__dateLockV2Bound) {
        inp.__dateLockV2Bound = true;
        const markUser = () => { lastUserPeriodInteractTs = Date.now(); };
        inp.addEventListener('pointerdown', markUser, true);
        inp.addEventListener('touchstart', markUser, true);
        inp.addEventListener('keydown', markUser, true);
        inp.addEventListener('change', function (ev) {
          if (!isEnforcingPeriod && (ev.isTrusted || (Date.now() - lastUserPeriodInteractTs < 3000))) {
            captureUserPeriodSelection();
          }
        });
      }
    }

    if (applyBtn && !applyBtn.__applyLockV2Bound) {
      applyBtn.__applyLockV2Bound = true;
      applyBtn.addEventListener('click', function (ev) {
        if (!isEnforcingPeriod && ev.isTrusted) {
          captureUserPeriodSelection();
        }
      }, true);
    }

    // Pantau perpindahan sesi di dropdown sesi agar langsung memuat periode milik sesi tersebut
    const allSelects = document.querySelectorAll('select');
    for (const sel of allSelects) {
      if (sel !== periodSelect && !sel.__sessionSwitchPeriodBound) {
        const hasSessionOpts = Array.from(sel.options).some((o) => /\(\d+\s*Trade\)/i.test(o.textContent || ''));
        if (hasSessionOpts) {
          sel.__sessionSwitchPeriodBound = true;
          sel.addEventListener('change', () => {
            setTimeout(enforceLockedPeriod, 150);
            setTimeout(enforceLockedPeriod, 650);
          });
        }
      }
    }
  }

  function isoToDmy(isoStr) {
    const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  function enforceLockedPeriod() {
    bindPeriodListeners();
    if (isEnforcingPeriod) return;
    // Jangan ganggu jika pengguna baru saja memilih tanggal secara manual
    if (Date.now() - lastUserPeriodInteractTs < 2000) return;

    const { periodSelect, dateInputs, applyBtn } = findPeriodControls();
    if (!periodSelect || periodSelect.options.length === 0) return;

    const { activeId, ses } = getActiveSessionInfo();
    if (!activeId) return;

    const locks = readPeriodLocks();
    const lock = locks[activeId] || null;

    const targetValue = (lock && lock.value) || (ses && ses.savedPeriodValue) || '';
    const targetLabel = (lock && lock.label) || (ses && ses.savedPeriodLabel) || '';
    const savedInputs = (lock && Array.isArray(lock.savedInputs))
      ? lock.savedInputs
      : ((ses && Array.isArray(ses.savedDateInputs)) ? ses.savedDateInputs : []);

    const opts = Array.from(periodSelect.options);
    let targetIdx = -1;

    if (targetValue) {
      targetIdx = opts.findIndex((o) => o.value === targetValue);
    }
    if (targetIdx === -1 && targetLabel) {
      targetIdx = opts.findIndex((o) => o.textContent.trim() === targetLabel);
    }
    if (targetIdx === -1 && ses && ses.appliedStartIso && ses.appliedEndIso && ses.appliedStartIso !== '2020-01-01') {
      const startDmy = isoToDmy(ses.appliedStartIso);
      const endDmy = isoToDmy(ses.appliedEndIso);
      targetIdx = opts.findIndex((o) => {
        const hay = `${o.value} ${o.textContent}`;
        return (hay.includes(ses.appliedStartIso) && hay.includes(ses.appliedEndIso)) ||
               (startDmy && endDmy && hay.includes(startDmy) && hay.includes(endDmy));
      });
    }
    if (targetIdx === -1 && ses && ses.name) {
      const yrMatch = String(ses.name).match(/\b(20\d{2})\b/);
      if (yrMatch) {
        const yr = yrMatch[1];
        targetIdx = opts.findIndex((o) => `${o.value} ${o.textContent}`.includes(yr));
      }
    }

    let needsSelectUpdate = (targetIdx !== -1 && periodSelect.selectedIndex !== targetIdx);
    let needsInputUpdate = false;
    if (savedInputs.length > 0 && dateInputs.length > 0) {
      for (let i = 0; i < savedInputs.length; i++) {
        const sv = savedInputs[i];
        const targetInp = (sv.id && document.getElementById(sv.id)) || dateInputs[sv.idx];
        if (targetInp && sv.value && targetInp.value !== sv.value) {
          needsInputUpdate = true;
          break;
        }
      }
    }

    if (!needsSelectUpdate && !needsInputUpdate) return;

    isEnforcingPeriod = true;
    try {
      if (needsSelectUpdate) {
        periodSelect.selectedIndex = targetIdx;
        periodSelect.value = opts[targetIdx].value;
        periodSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }

      if (savedInputs.length > 0) {
        setTimeout(() => {
          const refreshed = findPeriodControls();
          let changedAnyInput = false;
          for (let i = 0; i < savedInputs.length; i++) {
            const sv = savedInputs[i];
            const targetInp = (sv.id && document.getElementById(sv.id)) || refreshed.dateInputs[sv.idx];
            if (targetInp && sv.value && targetInp.value !== sv.value) {
              targetInp.value = sv.value;
              targetInp.dispatchEvent(new Event('input', { bubbles: true }));
              targetInp.dispatchEvent(new Event('change', { bubbles: true }));
              changedAnyInput = true;
            }
          }
          if (changedAnyInput && refreshed.applyBtn) {
            refreshed.applyBtn.click();
          }
        }, 80);
      }
    } finally {
      setTimeout(() => { isEnforcingPeriod = false; }, 300);
    }
  }

  // Cegah reset setelah fetch selesai memuat data harga/sesi
  if (typeof window.fetch === 'function' && !window.fetch.__periodGuardHooked) {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const res = await origFetch(input, init);
      try {
        const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (/\/api\/(backtest-prices|history|replay-sessions)/i.test(url)) {
          setTimeout(enforceLockedPeriod, 120);
          setTimeout(enforceLockedPeriod, 450);
        }
      } catch (_) {}
      return res;
    };
    window.fetch.__periodGuardHooked = true;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      enforceLockedPeriod();
      setTimeout(enforceLockedPeriod, 350);
      setTimeout(enforceLockedPeriod, 1100);
      setTimeout(enforceLockedPeriod, 2400);
    });
  } else {
    enforceLockedPeriod();
    setTimeout(enforceLockedPeriod, 350);
    setTimeout(enforceLockedPeriod, 1100);
    setTimeout(enforceLockedPeriod, 2400);
  }
})();
