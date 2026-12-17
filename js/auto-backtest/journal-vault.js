(function () {
  const VAULT_DB_NAME = 'xau_immutable_trade_vault_v1';
  const VAULT_STORE = 'trades_archive';
  let vaultDbPromise = null;

  function openVaultDB() {
    if (vaultDbPromise) return vaultDbPromise;
    vaultDbPromise = new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      try {
        const req = indexedDB.open(VAULT_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(VAULT_STORE)) {
            db.createObjectStore(VAULT_STORE, { keyPath: 'uid' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return vaultDbPromise;
  }

  function makeTradeUid(tr, sesId) {
    const t = tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp ?? '';
    const dir = tr.type ?? tr.side ?? tr.direction ?? '';
    const ep = tr.entryPrice ?? tr.entry ?? tr.openPrice ?? '';
    const xp = tr.exitPrice ?? tr.exit ?? tr.closePrice ?? '';
    const pnl = tr.pnl ?? tr.profit ?? 0;
    return `${sesId || 'default'}|${t}|${dir}|${ep}|${xp}|${pnl}`;
  }

  async function archiveTradesToVault(trades, sesId, sesName) {
    if (!Array.isArray(trades) || !trades.length) return;
    const db = await openVaultDB();
    if (!db) return;
    try {
      const tx = db.transaction(VAULT_STORE, 'readwrite');
      const store = tx.objectStore(VAULT_STORE);
      trades.forEach((tr) => {
        const uid = makeTradeUid(tr, sesId);
        store.put({
          uid,
          sessionId: sesId || 'default',
          sessionName: sesName || 'Sesi Backtest',
          savedAt: Date.now(),
          trade: JSON.parse(JSON.stringify(tr))
        });
      });
    } catch (_) {}
  }

  async function readAllVaultRecords() {
    const db = await openVaultDB();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(VAULT_STORE, 'readonly');
        const req = tx.objectStore(VAULT_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  // Ambil seluruh sesi dari localStorage utama
  function getStoredSessions() {
    try {
      const raw = localStorage.getItem('auto_bt_xau_replay_isolated_sessions_v1');
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveStoredSessions(list) {
    try {
      localStorage.setItem('auto_bt_xau_replay_isolated_sessions_v1', JSON.stringify(list));
    } catch (_) {}
  }

  // Arsipkan semua trade aktif ke IndexedDB Vault setiap kali state berubah
  async function syncVaultSnapshot() {
    const sessions = getStoredSessions();
    for (const s of sessions) {
      if (Array.isArray(s.closedTrades) && s.closedTrades.length) {
        await archiveTradesToVault(s.closedTrades, s.id, s.name);
      }
    }
    if (window.__XAU_SIM_BRIDGE__) {
      const st = window.__XAU_SIM_BRIDGE__.getState();
      const activeId = localStorage.getItem('auto_bt_xau_replay_active_session_id_v1') || 'default';
      if (Array.isArray(st.closedTrades) && st.closedTrades.length) {
        await archiveTradesToVault(st.closedTrades, activeId, 'Sesi Aktif');
      }
    }
  }

  // Pulihkan trade dari IndexedDB Vault atau sisa key localStorage lama
  async function recoverLostTrades() {
    const activeId = localStorage.getItem('auto_bt_xau_replay_active_session_id_v1');
    const sessions = getStoredSessions();
    const targetSes = sessions.find((s) => s.id === activeId) || sessions[0];

    let recovered = [];
    const records = await readAllVaultRecords();
    if (records.length) {
      const chosen = targetSes?.id
        ? records.filter((r) => r.sessionId === targetSes.id)
        : records.filter((r) => r.sessionId === 'default' || !r.sessionId);
      recovered = chosen.map((r) => r.trade);
    }

    // Cek juga sisa key localStorage lain jika vault kosong
    if (!recovered.length) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.startsWith('auto_bt_xau_replay_isolated_') || k.startsWith('auto_bt_xau_replay_sessions_backup_') || k.startsWith('xau_replay_')) continue;
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || 'null');
          if (Array.isArray(parsed) && parsed.length && parsed[0] && ('pnl' in parsed[0] || 'profit' in parsed[0] || 'entryPrice' in parsed[0])) {
            recovered = parsed;
            break;
          }
          if (parsed && typeof parsed === 'object') {
            const arr = parsed.closedTrades || parsed.trades || parsed.tradeHistory;
            if (Array.isArray(arr) && arr.length) {
              recovered = arr;
              break;
            }
          }
        } catch (_) {}
      }
    }

    if (!recovered.length) {
      if (typeof showToast === 'function') {
        showToast('ℹ️ Belum ada arsip trade tersimpan di Vault perangkat ini. Gunakan 📤 Restore jika punya file backup JSON.', true);
      }
      return;
    }

    if (targetSes) {
      const initBal = Number(targetSes.initialBalance) || 10000;
      const netPnl = recovered.reduce((sum, t) => sum + (Number(t.pnl ?? t.profit ?? 0) || 0), 0);
      targetSes.closedTrades = recovered;
      targetSes.balance = initBal + netPnl;
      targetSes.updatedAt = new Date().toISOString();
      saveStoredSessions(sessions);

      if (window.__XAU_SIM_BRIDGE__) {
        window.__XAU_SIM_BRIDGE__.applyState(targetSes, false);
      }
      try {
        await fetch('/api/replay-sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: targetSes })
        });
      } catch (_) {}

      if (typeof showToast === 'function') {
        showToast(`✅ Berhasil memulihkan ${recovered.length} transaksi ke sesi "${targetSes.name}"!`);
      }
    }
  }

  // Ekspor seluruh sesi & jurnal ke file .json di memori HP
  function downloadFullBackupJson() {
    syncVaultSnapshot();
    const sessions = getStoredSessions();
    const payload = {
      app: 'macro-backtest-terminal',
      exportedAt: new Date().toISOString(),
      activeSessionId: localStorage.getItem('auto_bt_xau_replay_active_session_id_v1'),
      sessions
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateTag = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `xauusd-jurnal-backup-${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (typeof showToast === 'function') showToast('📥 File backup jurnal (.json) berhasil diunduh!');
  }

  // Impor file backup .json dari memori HP
  function triggerRestoreJson() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const importedSessions = Array.isArray(data.sessions) ? data.sessions : (Array.isArray(data) ? data : null);
        if (!importedSessions || !importedSessions.length) {
          if (typeof showToast === 'function') showToast('❌ Format file backup tidak valid.', true);
          return;
        }
        saveStoredSessions(importedSessions);
        const nextActive = data.activeSessionId && importedSessions.some((s) => s.id === data.activeSessionId)
          ? data.activeSessionId
          : importedSessions[0].id;
        localStorage.setItem('auto_bt_xau_replay_active_session_id_v1', nextActive);

        for (const s of importedSessions) {
          await archiveTradesToVault(s.closedTrades || [], s.id, s.name);
          try {
            await fetch('/api/replay-sessions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ session: s })
            });
          } catch (_) {}
        }

        const activeSes = importedSessions.find((s) => s.id === nextActive) || importedSessions[0];
        if (window.__XAU_SIM_BRIDGE__) {
          window.__XAU_SIM_BRIDGE__.applyState(activeSes, false);
        }
        if (typeof showToast === 'function') {
          showToast(`✅ ${importedSessions.length} sesi & seluruh jurnal berhasil dipulihkan!`);
        }
        setTimeout(() => window.location.reload(), 600);
      } catch (_) {
        if (typeof showToast === 'function') showToast('❌ Gagal membaca file JSON.', true);
      }
    };
    inp.click();
  }

  // Sisipkan tombol Pulihkan, Backup, dan Restore di kartu JURNAL TRANSAKSI TERTUTUP
  function injectJournalVaultButtons() {
    if (document.getElementById('journalVaultToolbar')) return;
    const heading = Array.from(document.querySelectorAll('*')).find(
      (el) => el.children.length === 0 && /JURNAL TRANSAKSI TERTUTUP/i.test(el.textContent || '')
    );
    const card = heading ? (heading.closest('.card') || heading.parentElement) : null;
    if (!card) return;

    const bar = document.createElement('div');
    bar.id = 'journalVaultToolbar';
    bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;';
    bar.innerHTML = `
      <button type="button" id="btnVaultRecover" style="background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(16,185,129,0.45);border-radius:6px;padding:5px 9px;font-size:11px;font-weight:700;cursor:pointer;">🛟 Pulihkan</button>
      <button type="button" id="btnVaultBackup" style="background:rgba(56,189,248,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.45);border-radius:6px;padding:5px 9px;font-size:11px;font-weight:700;cursor:pointer;">📥 Backup JSON</button>
      <button type="button" id="btnVaultRestore" style="background:rgba(245,158,11,0.16);color:#fbbf24;border:1px solid rgba(245,158,11,0.45);border-radius:6px;padding:5px 9px;font-size:11px;font-weight:700;cursor:pointer;">📤 Restore JSON</button>
    `;

    const clearBtn = Array.from(card.querySelectorAll('button')).find((b) => /Hapus Jurnal/i.test(b.textContent || ''));
    if (clearBtn && clearBtn.parentElement) {
      clearBtn.parentElement.insertAdjacentElement('afterend', bar);
    } else {
      card.insertBefore(bar, card.children[1] || null);
    }

    document.getElementById('btnVaultRecover').onclick = recoverLostTrades;
    document.getElementById('btnVaultBackup').onclick = downloadFullBackupJson;
    document.getElementById('btnVaultRestore').onclick = triggerRestoreJson;
  }

  // Setiap ada aksi transaksi, langsung kunci ke IndexedDB Vault
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (/buy|sell|close|tutup|be/i.test(`${btn.id || ''} ${btn.textContent || ''}`)) {
      setTimeout(syncVaultSnapshot, 220);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectJournalVaultButtons();
      setTimeout(syncVaultSnapshot, 900);
    });
  } else {
    injectJournalVaultButtons();
    setTimeout(syncVaultSnapshot, 900);
  }
})();
