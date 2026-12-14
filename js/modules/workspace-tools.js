(function () {
  if (window.__MBT_WORKSPACE_LOADED__) return;
  window.__MBT_WORKSPACE_LOADED__ = true;

  let latestStrategyData = null;
  let activeFsTarget = null;
  let prevTargetStyle = '';
  let isLandscapeLocked = false;

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const resp = await origFetch.apply(this, args);
    try {
      const url = String(args[0]?.url || args[0] || '');
      if (url.includes('/api/xau-strategy')) {
        const clone = resp.clone();
        clone.json().then((data) => {
          if (data && typeof data === 'object') {
            latestStrategyData = data;
          }
        }).catch(() => {});
      }
    } catch (_) {}
    return resp;
  };

  function injectStyles() {
    const style = document.createElement('style');
    style.textContent = `
      .mbt-pro-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 12px 0;
        padding: 10px 14px;
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(245, 158, 11, 0.32);
        border-radius: 12px;
        backdrop-filter: blur(10px);
      }
      .mbt-pro-label {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.06em;
        color: #f59e0b;
        text-transform: uppercase;
      }
      .mbt-pro-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .mbt-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 7px 12px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        border: 1px solid rgba(148, 163, 184, 0.22);
        background: #0f172a;
        color: #f8fafc;
        transition: all 0.18s ease;
      }
      .mbt-btn:hover {
        border-color: #38bdf8;
        background: rgba(56, 189, 248, 0.12);
      }
      .mbt-btn-gold {
        background: linear-gradient(135deg, #f59e0b, #d97706);
        color: #060a12;
        border-color: transparent;
      }
      .mbt-btn-gold:hover {
        filter: brightness(1.08);
        background: linear-gradient(135deg, #f59e0b, #d97706);
      }
      .mbt-fs-active {
        position: fixed !important;
        top: 52px !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        z-index: 9998 !important;
        margin: 0 !important;
        padding: 0 !important;
        border-radius: 0 !important;
        background: #060a12 !important;
        overflow: hidden !important;
      }
      .mbt-fs-active .tv-lightweight-charts {
        width: 100% !important;
        height: 100% !important;
      }
      .mbt-fs-header-bg {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 52px;
        z-index: 9998;
        background: #060a12;
        border-bottom: 1px solid rgba(148, 163, 184, 0.16);
      }
      .mbt-fs-toolbar {
        position: fixed;
        top: 8px;
        right: 10px;
        left: 10px;
        height: 36px;
        z-index: 9999;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .mbt-fs-badge {
        background: rgba(15, 23, 42, 0.95);
        border: 1px solid rgba(245, 158, 11, 0.35);
        color: #f59e0b;
        font-size: 11px;
        font-weight: 700;
        padding: 6px 10px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .mbt-fs-exit {
        padding: 7px 12px;
        border-radius: 999px;
        background: rgba(239, 68, 68, 0.94);
        color: #fff;
        font-size: 12px;
        font-weight: 700;
        border: none;
        cursor: pointer;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
      }
      .mbt-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(2, 6, 23, 0.82);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .mbt-modal {
        width: 100%;
        max-width: 520px;
        max-height: 88vh;
        overflow-y: auto;
        background: #0f172a;
        border: 1px solid rgba(245, 158, 11, 0.35);
        border-radius: 16px;
        padding: 20px;
        color: #f8fafc;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      }
      .mbt-modal h3 {
        font-size: 16px;
        margin-bottom: 12px;
        color: #f59e0b;
      }
      .mbt-field {
        margin-bottom: 10px;
      }
      .mbt-field label {
        display: block;
        font-size: 11px;
        color: #94a3b8;
        margin-bottom: 4px;
      }
      .mbt-field input, .mbt-field textarea {
        width: 100%;
        padding: 9px 11px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        background: #060a12;
        color: #f8fafc;
        font-size: 13px;
      }
      .mbt-run-card {
        background: rgba(6, 10, 18, 0.75);
        border: 1px solid rgba(148, 163, 184, 0.16);
        border-radius: 10px;
        padding: 10px 12px;
        margin-top: 8px;
        font-size: 12px;
      }
      .mbt-share-banner {
        margin: 12px 0;
        padding: 14px 16px;
        border-radius: 12px;
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(56, 189, 248, 0.12));
        border: 1px solid rgba(16, 185, 129, 0.4);
        color: #f8fafc;
        font-size: 13px;
      }
      .mbt-toast {
        position: fixed;
        bottom: 20px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 10001;
        background: #10b981;
        color: #060a12;
        font-weight: 700;
        font-size: 12.5px;
        padding: 9px 16px;
        border-radius: 999px;
        box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
      }
    `;
    document.head.appendChild(style);
  }

  function showToast(msg, isError = false) {
    const t = document.createElement('div');
    t.className = 'mbt-toast';
    if (isError) {
      t.style.background = '#ef4444';
      t.style.color = '#fff';
    }
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  function getActiveCanvas() {
    const canvases = Array.from(document.querySelectorAll('canvas'));
    if (!canvases.length) return null;
    return canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
  }

  function getPureChartContainer() {
    const tvWrapper = document.querySelector('.tv-lightweight-charts');
    if (tvWrapper && tvWrapper.parentElement) {
      return tvWrapper.parentElement;
    }
    const canvas = getActiveCanvas();
    if (!canvas) return null;
    return canvas.closest('[id*="chart" i]') || canvas.parentElement;
  }

  function syncFsDimensions() {
    if (!activeFsTarget) return;
    const h = Math.max(240, window.innerHeight - 52);
    const w = window.innerWidth;
    activeFsTarget.style.setProperty('width', `${w}px`, 'important');
    activeFsTarget.style.setProperty('height', `${h}px`, 'important');
    activeFsTarget.style.setProperty('max-width', 'none', 'important');
    activeFsTarget.style.setProperty('max-height', 'none', 'important');
    if (window.__mbtActiveChart && typeof window.__mbtActiveChart.resize === 'function') {
      window.__mbtActiveChart.resize(w, h);
    }
  }

  function triggerCanvasRedraw() {
    syncFsDimensions();
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => syncFsDimensions());
    setTimeout(() => syncFsDimensions(), 90);
    setTimeout(() => syncFsDimensions(), 260);
  }

  function extractCurrentMetrics() {
    const s = latestStrategyData?.summary || latestStrategyData?.stats || latestStrategyData || {};
    const sy = document.querySelector('#startYear, select[name="startYear"]')?.value || '';
    const ey = document.querySelector('#endYear, select[name="endYear"]')?.value || '';
    const dateRange = s.dateRange || (sy && ey ? `${sy}–${ey}` : '2024–2026');

    const totalTrades = Number(s.totalTrades ?? s.tradesCount ?? (Array.isArray(latestStrategyData?.trades) ? latestStrategyData.trades.length : 0));
    const winRate = Number(s.winRate ?? 0);
    const netPips = Number(s.netPips ?? s.totalPips ?? 0);

    return {
      dateRange,
      totalTrades: Number.isFinite(totalTrades) ? totalTrades : 0,
      winRate: Number.isFinite(winRate) ? Number(winRate.toFixed(2)) : 0,
      netPips: Number.isFinite(netPips) ? Number(netPips.toFixed(1)) : 0,
      wins: Number(s.wins || 0),
      losses: Number(s.losses || 0)
    };
  }

  function takeChartSnapshot() {
    const src = getActiveCanvas();
    if (!src || src.width === 0 || src.height === 0) {
      showToast('Grafik belum dimuat. Jalankan simulasi terlebih dahulu.', true);
      return;
    }

    const metrics = extractCurrentMetrics();
    const headerH = 54;
    const footerH = 32;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height + headerH + footerH;

    const ctx = out.getContext('2d');
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, out.width, headerH);
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('MACRO BACKTEST TERMINAL • XAUUSD H4', 18, 23);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px monospace';
    ctx.fillText(
      `Periode: ${metrics.dateRange}  |  Trades: ${metrics.totalTrades}  |  Win Rate: ${metrics.winRate}%  |  Net: ${metrics.netPips >= 0 ? '+' : ''}${metrics.netPips} pips`,
      18,
      43
    );

    ctx.drawImage(src, 0, headerH);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, headerH + src.height, out.width, footerH);
    ctx.fillStyle = '#64748b';
    ctx.font = '12px monospace';
    const stamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
    ctx.fillText(`Verified Forex Factory Snapshot • ${stamp}`, 18, headerH + src.height + 20);

    const link = document.createElement('a');
    const fileDate = new Date().toISOString().slice(0, 10);
    link.download = `XAUUSD-H4-Snapshot-${fileDate}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
    showToast('Snapshot grafik PNG berhasil diunduh!');
  }

  function exitFullScreenMode() {
    const restoredTarget = activeFsTarget;
    if (activeFsTarget) {
      activeFsTarget.classList.remove('mbt-fs-active');
      if (prevTargetStyle) {
        activeFsTarget.setAttribute('style', prevTargetStyle);
      } else {
        activeFsTarget.removeAttribute('style');
      }
      activeFsTarget = null;
      prevTargetStyle = '';
    }
    document.getElementById('mbtFsHeaderBg')?.remove();
    document.getElementById('mbtFsToolbar')?.remove();
    document.body.style.overflow = '';
    if (isLandscapeLocked && screen.orientation && screen.orientation.unlock) {
      try { screen.orientation.unlock(); } catch (_) {}
      isLandscapeLocked = false;
    }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    setTimeout(() => {
      if (restoredTarget && window.__mbtActiveChart && typeof window.__mbtActiveChart.resize === 'function') {
        const w = restoredTarget.clientWidth || window.innerWidth;
        const h = window.__mbtDefaultChartHeight || 400;
        window.__mbtActiveChart.resize(w, h);
      }
      window.dispatchEvent(new Event('resize'));
    }, 80);
  }

  function toggleOrientation() {
    if (!screen.orientation || !screen.orientation.lock) {
      showToast('Putar HP secara fisik untuk mengganti tampilan potret/lanskap.');
      return;
    }
    if (!isLandscapeLocked) {
      screen.orientation.lock('landscape').then(() => {
        isLandscapeLocked = true;
        triggerCanvasRedraw();
      }).catch(() => {
        showToast('Putar HP secara fisik ke samping untuk mode lanskap.');
      });
    } else {
      screen.orientation.lock('portrait').then(() => {
        isLandscapeLocked = false;
        triggerCanvasRedraw();
      }).catch(() => {
        try { screen.orientation.unlock(); } catch (_) {}
        isLandscapeLocked = false;
      });
    }
  }

  function toggleFullScreen() {
    if (activeFsTarget) {
      exitFullScreenMode();
      return;
    }

    const target = getPureChartContainer();
    if (!target) {
      showToast('Grafik belum siap ditampilkan layar penuh.', true);
      return;
    }

    prevTargetStyle = target.getAttribute('style') || '';
    activeFsTarget = target;
    target.classList.add('mbt-fs-active');
    document.body.style.overflow = 'hidden';

    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    const headerBg = document.createElement('div');
    headerBg.className = 'mbt-fs-header-bg';
    headerBg.id = 'mbtFsHeaderBg';
    document.body.appendChild(headerBg);

    const toolbar = document.createElement('div');
    toolbar.className = 'mbt-fs-toolbar';
    toolbar.id = 'mbtFsToolbar';
    toolbar.innerHTML = `
      <span class="mbt-fs-badge">XAUUSD H4</span>
      <div style="display:flex;gap:6px;align-items:center;">
        <button type="button" class="mbt-btn" id="mbtFsRotateBtn" style="padding:6px 10px;">🔄 Putar</button>
        <button type="button" class="mbt-btn" id="mbtFsSnapBtn" style="padding:6px 10px;">📸</button>
        <button type="button" class="mbt-fs-exit" id="mbtFsExitBtn">✕ Keluar</button>
      </div>
    `;
    document.body.appendChild(toolbar);

    document.getElementById('mbtFsRotateBtn').onclick = toggleOrientation;
    document.getElementById('mbtFsSnapBtn').onclick = takeChartSnapshot;
    document.getElementById('mbtFsExitBtn').onclick = exitFullScreenMode;

    triggerCanvasRedraw();
  }

  window.addEventListener('resize', () => {
    if (activeFsTarget) {
      syncFsDimensions();
    }
  });

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && activeFsTarget) {
      exitFullScreenMode();
    } else if (activeFsTarget) {
      triggerCanvasRedraw();
    }
  });

  async function openJournalModal() {
    const metrics = extractCurrentMetrics();
    const backdrop = document.createElement('div');
    backdrop.className = 'mbt-modal-backdrop';
    backdrop.innerHTML = `
      <div class="mbt-modal">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h3 style="margin:0;">☁️ Simpan & Bagikan Hasil Backtest (Neon)</h3>
          <button class="mbt-btn" id="mbtCloseModal">✕</button>
        </div>
        <div class="mbt-field">
          <label>Judul Sesi Backtest</label>
          <input id="mbtRunTitle" value="XAUUSD H4 • ${metrics.dateRange}" />
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;font-size:12px;">
          <div style="background:#060a12;padding:8px;border-radius:8px;">
            <div style="color:#64748b;font-size:10px;">TOTAL TRADES</div>
            <strong>${metrics.totalTrades}</strong>
          </div>
          <div style="background:#060a12;padding:8px;border-radius:8px;">
            <div style="color:#64748b;font-size:10px;">WIN RATE</div>
            <strong style="color:#38bdf8;">${metrics.winRate}%</strong>
          </div>
          <div style="background:#060a12;padding:8px;border-radius:8px;">
            <div style="color:#64748b;font-size:10px;">NET PIPS</div>
            <strong style="color:${metrics.netPips >= 0 ? '#10b981' : '#ef4444'};">${metrics.netPips >= 0 ? '+' : ''}${metrics.netPips}</strong>
          </div>
        </div>
        <div class="mbt-field">
          <label>Catatan Evaluasi / Jurnal</label>
          <textarea id="mbtRunNotes" rows="2" placeholder="Contoh: Eksekusi 2-tahap candle H4 stabil pada rilis NFP & CPI..."></textarea>
        </div>
        <button class="mbt-btn mbt-btn-gold" id="mbtSaveRunBtn" style="width:100%;justify-content:center;padding:10px;">
          💾 Simpan ke Cloud Neon & Salin Tautan
        </button>

        <div style="margin-top:18px;border-top:1px solid rgba(148,163,184,0.16);padding-top:12px;">
          <div style="font-size:12px;font-weight:700;color:#94a3b8;margin-bottom:6px;">RIWAYAT TERSIMPAN DI NEON POSTGRESQL</div>
          <div id="mbtSavedList" style="font-size:12px;color:#94a3b8;">Memuat riwayat dari Neon...</div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    backdrop.querySelector('#mbtCloseModal').onclick = () => backdrop.remove();
    backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };

    async function loadSavedRuns() {
      const listEl = backdrop.querySelector('#mbtSavedList');
      try {
        const res = await origFetch('/api/db-journal');
        const json = await res.json();
        if (!json.ok) throw new Error(json.error || 'Gagal memuat');
        if (!json.items.length) {
          listEl.innerHTML = '<div style="padding:8px 0;">Belum ada riwayat backtest tersimpan.</div>';
          return;
        }
        listEl.innerHTML = json.items.map((item) => {
          const shareUrl = `${window.location.origin}${window.location.pathname}?share=${item.id}`;
          return `
            <div class="mbt-run-card">
              <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                <strong style="color:#f8fafc;">${item.title}</strong>
                <span style="color:#f59e0b;font-family:monospace;">#${item.id}</span>
              </div>
              <div style="color:#94a3b8;margin-bottom:6px;">
                Periode: ${item.date_range} • Trades: ${item.total_trades} • WR: ${item.win_rate}% • Net: ${Number(item.net_pips) >= 0 ? '+' : ''}${item.net_pips} pips
              </div>
              ${item.notes ? `<div style="color:#cbd5e1;font-style:italic;margin-bottom:6px;">"${item.notes}"</div>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="mbt-btn" data-copy="${shareUrl}">🔗 Salin Link</button>
                <a class="mbt-btn" href="${shareUrl}" style="text-decoration:none;">👁️ Buka</a>
                <button class="mbt-btn" data-del="${item.id}" style="color:#fca5a5;">🗑️ Hapus</button>
              </div>
            </div>
          `;
        }).join('');

        listEl.querySelectorAll('[data-copy]').forEach((btn) => {
          btn.onclick = () => {
            navigator.clipboard?.writeText(btn.dataset.copy).catch(() => {});
            showToast('Tautan berbagi disalin ke clipboard!');
          };
        });

        listEl.querySelectorAll('[data-del]').forEach((btn) => {
          btn.onclick = async () => {
            await origFetch(`/api/db-journal?id=${btn.dataset.del}`, { method: 'DELETE' });
            showToast('Riwayat dihapus');
            loadSavedRuns();
          };
        });
      } catch (err) {
        listEl.innerHTML = `<div style="color:#fca5a5;">Gagal memuat database: ${err.message}</div>`;
      }
    }

    backdrop.querySelector('#mbtSaveRunBtn').onclick = async () => {
      const btn = backdrop.querySelector('#mbtSaveRunBtn');
      btn.disabled = true;
      btn.textContent = 'Menyimpan ke Neon...';
      try {
        const title = backdrop.querySelector('#mbtRunTitle').value.trim() || 'Backtest XAUUSD H4';
        const notes = backdrop.querySelector('#mbtRunNotes').value.trim();
        const res = await origFetch('/api/db-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            dateRange: metrics.dateRange,
            totalTrades: metrics.totalTrades,
            winRate: metrics.winRate,
            netPips: metrics.netPips,
            notes,
            payload: { wins: metrics.wins, losses: metrics.losses }
          })
        });
        const json = await res.json();
        if (!json.ok) throw new Error(json.error || 'Gagal menyimpan');
        const shareUrl = `${window.location.origin}${window.location.pathname}?share=${json.item.id}`;
        navigator.clipboard?.writeText(shareUrl).catch(() => {});
        showToast(`Tersimpan! Tautan #${json.item.id} otomatis disalin.`);
        loadSavedRuns();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = '💾 Simpan ke Cloud Neon & Salin Tautan';
      }
    };

    loadSavedRuns();
  }

  async function checkSharedBanner() {
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');
    if (!shareId) return;

    try {
      const res = await origFetch(`/api/db-journal?id=${encodeURIComponent(shareId)}`);
      const json = await res.json();
      if (!json.ok || !json.item) return;
      const item = json.item;
      const banner = document.createElement('div');
      banner.className = 'mbt-share-banner';
      banner.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11px;font-weight:700;color:#6ee7b7;letter-spacing:0.05em;">SHARED BACKTEST REPORT • NEON VERIFIED #${item.id}</div>
            <strong style="font-size:15px;">${item.title}</strong>
            <div style="color:#cbd5e1;margin-top:4px;">
              Periode: <strong>${item.date_range}</strong> • Trades: <strong>${item.total_trades}</strong> • Win Rate: <strong>${item.win_rate}%</strong> • Net: <strong>${Number(item.net_pips) >= 0 ? '+' : ''}${item.net_pips} pips</strong>
            </div>
            ${item.notes ? `<div style="margin-top:4px;color:#e2e8f0;font-style:italic;">Catatan: "${item.notes}"</div>` : ''}
          </div>
          <button class="mbt-btn" id="mbtCloseShareBanner">Tutup</button>
        </div>
      `;
      const mainContainer = document.querySelector('main, .container') || document.body;
      mainContainer.prepend(banner);
      banner.querySelector('#mbtCloseShareBanner').onclick = () => banner.remove();
    } catch (_) {}
  }

  function mountToolbar() {
    injectStyles();
    checkSharedBanner();

    const bar = document.createElement('div');
    bar.className = 'mbt-pro-bar';
    bar.innerHTML = `
      <span class="mbt-pro-label">⚡ Workspace Pro Tools</span>
      <div class="mbt-pro-actions">
        <button type="button" class="mbt-btn" id="mbtSnapBtn">📸 Snapshot PNG</button>
        <button type="button" class="mbt-btn" id="mbtFsBtn">⛶ Full Screen</button>
        <button type="button" class="mbt-btn mbt-btn-gold" id="mbtCloudBtn">☁️ Simpan & Bagikan</button>
      </div>
    `;

    const canvas = getActiveCanvas();
    const anchor = canvas
      ? (canvas.closest('.chart-container, .chart-box, .card, section') || canvas.parentElement)
      : (document.querySelector('main, .container') || document.body);
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(bar, anchor);
    } else {
      document.body.prepend(bar);
    }

    document.getElementById('mbtSnapBtn').onclick = takeChartSnapshot;
    document.getElementById('mbtFsBtn').onclick = toggleFullScreen;
    document.getElementById('mbtCloudBtn').onclick = openJournalModal;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountToolbar);
  } else {
    mountToolbar();
  }
})();
