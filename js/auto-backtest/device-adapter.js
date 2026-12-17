(function () {
  const MODE_PREF_KEY = 'xau_replay_device_mode_v1'; // 'auto' | 'mobile' | 'desktop'
  let userPref = 'auto';
  try {
    userPref = localStorage.getItem(MODE_PREF_KEY) || 'auto';
  } catch (_) {}

  function detectDeviceType() {
    if (userPref === 'mobile' || userPref === 'desktop') return userPref;
    const w = window.innerWidth || document.documentElement.clientWidth || 1024;
    const isTouchPhone = /Android|iPhone|iPod|Windows Phone|Mobile/i.test(navigator.userAgent || '');
    if (w <= 820 || (isTouchPhone && w <= 920)) return 'mobile';
    return 'desktop';
  }

  function tagAdaptiveContainers() {
    // 1. Tandai baris pembungkus tombol BUY & SELL
    const buyBtn = document.getElementById('buyMarketBtn') || document.getElementById('buyBtn');
    const sellBtn = document.getElementById('sellMarketBtn') || document.getElementById('sellBtn');
    if (buyBtn && sellBtn && buyBtn.parentElement) {
      buyBtn.parentElement.classList.add('adaptive-order-row');
      // Pastikan tombol SELL memiliki teks yang jelas jika kosong
      if (!sellBtn.textContent.trim()) {
        sellBtn.textContent = '🔴 SELL';
      }
    }

    // 2. Tandai grid 2 kolom utama (Parameter Risiko & Analitik Performa)
    const riskHeading = Array.from(document.querySelectorAll('h2, h3, div, span')).find(
      (el) => el.children.length === 0 && /PARAMETER RISIKO/i.test(el.textContent || '')
    );
    if (riskHeading) {
      const riskCard = riskHeading.closest('.card, .panel, section, div[style*="border"]') || riskHeading.parentElement;
      if (riskCard && riskCard.parentElement && riskCard.parentElement.children.length >= 2) {
        riskCard.parentElement.classList.add('adaptive-main-grid');
      }

      // Cari baris BALANCE / EQUITY / FLOATING di dalam panel risiko
      if (riskCard) {
        riskCard.querySelectorAll('div').forEach((box) => {
          const txt = box.textContent || '';
          if (box.children.length === 3 && /BALANCE/i.test(txt) && /EQUITY/i.test(txt) && /FLOATING/i.test(txt)) {
            box.classList.add('adaptive-metrics-3col');
          }
          if (box.children.length === 3 && /LOT SIZE/i.test(txt) && /SL/i.test(txt) && /TP/i.test(txt)) {
            box.classList.add('adaptive-inputs-3col');
          }
          if (box.querySelectorAll('button').length >= 4 && /0\.01\s*Lot/i.test(txt)) {
            box.classList.add('adaptive-presets-wrap');
          }
        });
      }
    }

    // 3. Bungkus semua <table> jurnal dengan wadah scroll horizontal terisolasi
    document.querySelectorAll('table').forEach((tbl) => {
      if (tbl.parentElement && !tbl.parentElement.classList.contains('adaptive-table-scroll')) {
        const wrapper = document.createElement('div');
        wrapper.className = 'adaptive-table-scroll';
        tbl.parentNode.insertBefore(wrapper, tbl);
        wrapper.appendChild(tbl);
      }
    });
  }

  function injectDeviceSwitchButton() {
    if (document.getElementById('deviceModeSwitchBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'deviceModeSwitchBtn';
    btn.className = 'device-mode-pill';
    btn.title = 'Ketuk untuk ganti tampilan Otomatis / Mode HP / Mode Komputer';
    btn.onclick = () => {
      userPref = userPref === 'auto' ? 'mobile' : (userPref === 'mobile' ? 'desktop' : 'auto');
      try { localStorage.setItem(MODE_PREF_KEY, userPref); } catch (_) {}
      applyAdaptiveLayout();
      if (typeof showToast === 'function') {
        const label = userPref === 'auto'
          ? `🔄 Tampilan Otomatis (${detectDeviceType() === 'mobile' ? 'Mode HP' : 'Mode Komputer'})`
          : (userPref === 'mobile' ? '📱 Tampilan Khusus HP Aktif' : '💻 Tampilan Komputer / PC Aktif');
        showToast(label);
      }
    };

    // Sisipkan di header atas atau di samping status cloud sync
    const headerRow = document.querySelector('header, .topbar, .nav-bar') || document.getElementById('cloudSyncStatus')?.parentElement;
    if (headerRow) {
      headerRow.appendChild(btn);
    }
  }

  function updateSwitchButtonLabel(activeMode) {
    const btn = document.getElementById('deviceModeSwitchBtn');
    if (!btn) return;
    if (userPref === 'auto') {
      btn.textContent = activeMode === 'mobile' ? '📱 Auto: HP' : '💻 Auto: PC';
    } else if (userPref === 'mobile') {
      btn.textContent = '📱 Mode HP';
    } else {
      btn.textContent = '💻 Mode PC';
    }
  }

  function syncChartDimensions(activeMode) {
    const chartEl = document.getElementById('replayChart') || document.getElementById('chartContainer') || document.getElementById('tvChartContainer');
    if (!chartEl) return;
    const targetH = activeMode === 'mobile' ? 285 : 440;
    chartEl.style.height = targetH + 'px';
    if (typeof chart !== 'undefined' && chart && typeof chart.resize === 'function') {
      try {
        chart.resize(chartEl.clientWidth || window.innerWidth - 24, targetH);
      } catch (_) {}
    }
    window.dispatchEvent(new Event('resize'));
  }

  function applyAdaptiveLayout() {
    const mode = detectDeviceType();
    document.documentElement.setAttribute('data-device', mode);
    tagAdaptiveContainers();
    injectDeviceSwitchButton();
    updateSwitchButtonLabel(mode);
    setTimeout(() => syncChartDimensions(mode), 80);
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const mode = detectDeviceType();
      if (document.documentElement.getAttribute('data-device') !== mode) {
        applyAdaptiveLayout();
      } else {
        updateSwitchButtonLabel(mode);
      }
    }, 150);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyAdaptiveLayout);
  } else {
    applyAdaptiveLayout();
  }
})();
