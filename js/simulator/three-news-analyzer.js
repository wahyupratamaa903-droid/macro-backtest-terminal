(function () {
  const IDB_NAME = 'xau_macro_terminal_zl_v1';
  const IDB_STORE = 'kv_cache';

  let dbPromise = null;
  let workerInstance = null;
  let reqSeq = 1;
  const pendingReqs = new Map();
  let capturedNetworkEvents = [];
  const fetchedYearsSet = new Set();
  let isPatchingJournalDom = false;
  let journalObserverAttached = false;
  let threeNewsDebounceTimer = null;
  let lastObservedThreeNewsSig = null;

  function computeThreeNewsTradesSig(trades) {
    const arr = Array.isArray(trades) ? trades : [];
    const t0 = arr[0];
    return arr.length + '|' + (t0 ? [t0.id ?? '', t0.exitTime ?? t0.closeTime ?? '', t0.pnl ?? t0.profit ?? '', t0.reason ?? ''].join(':') : '');
  }

  // === A. SADAP RESPONS /api/replay-news SECARA OTOMATIS ===
  const origFetchForNews = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await origFetchForNews(input, init);
    try {
      const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      if (url.includes('/api/replay-news') && res && res.ok) {
        const clone = res.clone();
        clone.json().then((data) => {
          const arr = Array.isArray(data) ? data : (data.events || data.news || data.data || []);
          if (Array.isArray(arr) && arr.length > 0) {
            capturedNetworkEvents = capturedNetworkEvents.concat(arr);
            setTimeout(() => refreshThreeNewsPanel(), 150);
          }
        }).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  // === B. DOM GUARD & RENDERER TERISOLASI UNTUK TABEL JURNAL ===
  function findJournalTbody() {
    const tables = document.querySelectorAll('table');
    for (const tbl of tables) {
      const headText = (tbl.tHead ? tbl.tHead.textContent : tbl.textContent) || '';
      if (headText.includes('Waktu Entry') && headText.includes('Arah')) {
        return tbl.tBodies && tbl.tBodies[0] ? tbl.tBodies[0] : tbl.querySelector('tbody');
      }
    }
    return null;
  }

  function formatTradeTimeWib(tr) {
    const raw = tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp ?? '-';
    if (typeof raw === 'string' && raw.includes('WIB')) return raw;
    let sec = null;
    if (typeof raw === 'number') sec = raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw);
    else if (/^\d+$/.test(String(raw).trim())) {
      const n = Number(raw);
      sec = n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
    }
    if (sec) {
      const d = new Date((sec + 7 * 3600) * 1000);
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mi = String(d.getUTCMinutes()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${hh}:${mi} WIB`;
    }
    return String(raw);
  }

  function getActiveSessionTrades() {
    if (typeof window.__GET_LIVE_SESSION_TRADES__ === 'function') {
      return window.__GET_LIVE_SESSION_TRADES__();
    }
    try {
      const rawList = localStorage.getItem('xau_replay_isolated_sessions_v1');
      const activeId = localStorage.getItem('xau_replay_active_session_id_v1');
      if (rawList) {
        const list = JSON.parse(rawList);
        const found = list.find((s) => s.id === activeId);
        if (found && Array.isArray(found.closedTrades)) {
          return found.closedTrades;
        }
      }
    } catch (_) {}
    return [];
  }

  function enforceJournalDOM(explicitTrades) {
    const tbody = findJournalTbody();
    if (!tbody) return;

    if (!journalObserverAttached && window.MutationObserver) {
      journalObserverAttached = true;
      const obs = new MutationObserver(() => {
        if (isPatchingJournalDom) return;
        enforceJournalDOM();
        const curSig = computeThreeNewsTradesSig(getActiveSessionTrades());
        if (lastObservedThreeNewsSig !== null && curSig !== lastObservedThreeNewsSig) {
          lastObservedThreeNewsSig = curSig;
          scheduleThreeNewsRefresh();
        }
      });
      obs.observe(tbody, { childList: true });
    }

    const trades = Array.isArray(explicitTrades) ? explicitTrades : getActiveSessionTrades();

    const card = tbody.closest('.card') || tbody.parentElement;
    if (card) {
      const badges = card.querySelectorAll('span, div, button');
      for (const el of badges) {
        if (el.children.length === 0 && /Tersimpan\s*\(\d+\s*Trade\)/i.test(el.textContent || '')) {
          el.textContent = `💾 Tersimpan (${trades.length} Trade)`;
        }
      }
    }

    if (trades.length === 0) {
      const alreadyEmpty = tbody.rows.length === 1 && (tbody.textContent || '').includes('Belum ada transaksi selesai');
      if (!alreadyEmpty) {
        isPatchingJournalDom = true;
        try {
          tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:16px;color:#64748b;font-size:12px;">Belum ada transaksi selesai pada sesi ini.</td></tr>';
        } finally {
          isPatchingJournalDom = false;
        }
      }
      return;
    }

    const __toTradeMs = (tr) => {
      if (!tr || typeof tr !== 'object') return null;
      const raw = tr.closeTime ?? tr.closedAt ?? tr.exitTime ?? tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp;
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
      if (typeof raw === 'string') { const p = Date.parse(raw); if (Number.isFinite(p)) return p; }
      return null;
    };
    const __t0 = trades.length > 1 ? __toTradeMs(trades[0]) : null;
    const __tN = trades.length > 1 ? __toTradeMs(trades[trades.length - 1]) : null;
    const orderedTrades = (__t0 !== null && __tN !== null && __t0 < __tN) ? [...trades].reverse() : trades;

    const newestTrade = orderedTrades[0];
    const expectedFirstTime = formatTradeTimeWib(newestTrade);
    const firstRowText = tbody.rows.length > 0 ? (tbody.rows[0].textContent || '') : '';
    const isExactMatch = tbody.rows.length === orderedTrades.length && firstRowText.includes(expectedFirstTime);
    if (isExactMatch) return;

    const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const colCount = (tbody.parentElement && tbody.parentElement.tHead && tbody.parentElement.tHead.rows[0])
      ? tbody.parentElement.tHead.rows[0].cells.length
      : 9;

    const rowsHtml = orderedTrades.map((tr, idx) => {
      const num = tr.id ?? (orderedTrades.length - idx);
      const __dirCands = [tr.side, tr.type, tr.direction, tr.action, tr.dir];
      let isBuy = true;
      for (let __di = 0; __di < __dirCands.length; __di++) {
        const __u = String(__dirCands[__di] ?? '').toUpperCase();
        if (__u.includes('SELL') || __u === 'SHORT') { isBuy = false; break; }
        if (__u.includes('BUY') || __u === 'LONG') { isBuy = true; break; }
      }
      const dirColor = isBuy ? '#22c55e' : '#ef4444';
      const lot = Number(tr.lot ?? tr.lots ?? tr.volume ?? 0.1).toFixed(2).replace(/\.00$/, '.0');
      const normTr = (typeof window.__NORMALIZE_XAU_TRADE__ === 'function') ? (window.__NORMALIZE_XAU_TRADE__(tr, idx) || tr) : tr;
      const timeStr = (normTr.entryTime && normTr.entryTime !== '-') ? normTr.entryTime : formatTradeTimeWib(normTr);
      const rawEntryPx = Number(tr.entryPrice ?? tr.entry ?? tr.openPrice ?? 0);
        const rawExitPx = Number(tr.exitPrice ?? tr.exit ?? tr.closePrice ?? 0);
        const __instTag = String(tr.instrument || tr.pair || (rawEntryPx > 0 && rawEntryPx < 50 ? 'EURUSD' : 'XAUUSD')).toUpperCase();
        const __pxDec = Number.isFinite(Number(tr.decimals)) ? Number(tr.decimals) : (__instTag.includes('EURUSD') ? 5 : 2);
        const entryPx = Number.isFinite(rawEntryPx) ? rawEntryPx.toFixed(__pxDec) : '-';
        const exitPx = Number.isFinite(rawExitPx) ? rawExitPx.toFixed(__pxDec) : '-';
      const pips = Number(tr.pips ?? 0);
      const pnl = Number(tr.pnl ?? tr.profit ?? 0);
      const pnlColor = pnl >= 0 ? '#22c55e' : '#ef4444';
      const note = tr.catalyst ?? tr.event ?? tr.reason ?? tr.note ?? '-';

      const cells = [
        `<td style="color:#94a3b8;font-family:'JetBrains Mono',monospace;">#${escHtml(num)}</td>`,
        `<td style="color:${dirColor};font-weight:800;">${isBuy ? 'BUY' : 'SELL'}</td>`,
        `<td style="font-family:'JetBrains Mono',monospace;">${lot}</td>`,
        `<td style="font-family:'JetBrains Mono',monospace;white-space:nowrap;">${escHtml(timeStr)}</td>`,
        `<td style="font-family:'JetBrains Mono',monospace;">${entryPx}</td>`,
        `<td style="font-family:'JetBrains Mono',monospace;">${exitPx}</td>`,
        `<td style="color:#cbd5e1;font-size:11px;white-space:nowrap;">${escHtml(note)}</td>`,
        `<td style="color:${pnlColor};font-family:'JetBrains Mono',monospace;">${pips >= 0 ? '+' : ''}${Number.isInteger(pips) ? pips.toFixed(0) : pips.toFixed(1)}</td>`,
          `<td style="color:${pnlColor};font-weight:800;font-family:'JetBrains Mono',monospace;">${pnl >= 0 ? '+$' : '-$'}${Math.abs(pnl).toFixed(2)}</td>`
      ];
      return `<tr>${cells.slice(0, colCount).join('')}</tr>`;
    }).join('');

    isPatchingJournalDom = true;
    try {
      tbody.innerHTML = rowsHtml;
    } finally {
      isPatchingJournalDom = false;
    }
  }

  window.__ENFORCE_JOURNAL_DOM__ = enforceJournalDOM;

  // === C. INDEXEDDB & MULTI-YEAR EVENT LOADER ===
  function openZLDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openZLDatabase();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbSet(key, payload) {
    const db = await openZLDatabase();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({ key, updatedAt: Date.now(), payload });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function ensureYearEventsLoaded(yearStr) {
    if (!yearStr || fetchedYearsSet.has(yearStr)) return;
    fetchedYearsSet.add(yearStr);
    const cacheKey = `macro_events_year_${yearStr}`;
    const cached = await idbGet(cacheKey);
    if (cached && Array.isArray(cached.payload) && cached.payload.length > 0) {
      capturedNetworkEvents = capturedNetworkEvents.concat(cached.payload);
      return;
    }
    try {
      const res = await origFetchForNews(`/api/replay-news?start=${yearStr}-01-01&end=${yearStr}-12-31`);
      if (res && res.ok) {
        const data = await res.json();
        const arr = Array.isArray(data) ? data : (data.events || data.news || data.data || []);
        if (arr.length > 0) {
          capturedNetworkEvents = capturedNetworkEvents.concat(arr);
          await idbSet(cacheKey, arr);
        }
      }
    } catch (_) {}
  }

  async function resolveVerifiedMacroEvents(trades) {
    // Pastikan berita tahun 2025 + tahun-tahun pada jurnal transaksi aktif ikut dimuat
    const yearsToLoad = new Set(['2025', '2026']);
    for (const tr of trades) {
      const s = formatTradeTimeWib(tr);
      const m = s.match(/\b(20\d{2})\b/);
      if (m) yearsToLoad.add(m[1]);
    }
    await Promise.all(Array.from(yearsToLoad).map((yr) => ensureYearEventsLoaded(yr)));

    const baseCached = await idbGet('verified_macro_events_full_v2');
    const baseEvs = (baseCached && Array.isArray(baseCached.payload)) ? baseCached.payload : [];
    return [...baseEvs, ...capturedNetworkEvents];
  }

  // === D. WEB WORKER PERBANDINGAN 3 BERITA UTAMA (NFP vs CPI vs SUKU BUNGA) ===
  function threeNewsWorkerMain() {
    // Jadwal terverifikasi 3 Berita Utama USD tahun 2026 (WIB) sebagai pengaman jika arsip statis berhenti di 2025
    const VERIFIED_2026_CORE_SCHEDULE = [
      // NFP 2026 (12 rilis resmi, sinkron dengan ff-verified-2025-2026-supplement.js)
      { title: 'Non-Farm Employment Change', time: '2026-01-09 20:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-02-11 20:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-03-06 20:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-04-03 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-05-08 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-06-05 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-07-02 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-08-07 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-09-04 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-10-02 19:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-11-06 20:30 WIB' },
      { title: 'Non-Farm Employment Change', time: '2026-12-04 20:30 WIB' },
      // CPI y/y 2026 (11 rilis resmi; Okt 2026 tidak memiliki basis y/y)
      { title: 'CPI y/y', time: '2026-01-13 20:30 WIB' },
      { title: 'CPI y/y', time: '2026-02-13 20:30 WIB' },
      { title: 'CPI y/y', time: '2026-03-11 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-04-10 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-05-12 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-06-10 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-07-14 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-08-12 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-09-11 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-10-14 19:30 WIB' },
      { title: 'CPI y/y', time: '2026-12-10 20:30 WIB' },
      // FOMC / Federal Funds Rate 2026 (8 rilis resmi)
      { title: 'Federal Funds Rate', time: '2026-01-29 02:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-03-19 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-04-30 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-06-18 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-07-30 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-09-17 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-10-29 01:00 WIB' },
      { title: 'Federal Funds Rate', time: '2026-12-10 02:00 WIB' }
    ];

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
        const hhmm = wibMatch[2].padStart(5, '0');
        const hasTz = /[Zz]|[+-]\d{2}:?\d{2}$/.test(s);
        if (hasTz) {
          const ms = Date.parse(s);
          return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
        }
        const ms = Date.parse(wibMatch[1] + 'T' + hhmm + ':00+07:00');
        return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
      }
      const dateOnly = s.match(/^(\d{4}-\d{2}-\d{2})$/);
      if (dateOnly) {
        const ms = Date.parse(dateOnly[1] + 'T20:30:00+07:00');
        return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
      }
      const ms = Date.parse(s);
      return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
    }

    function parseEventEpochSec(ev) {
      if (!ev || typeof ev !== 'object') return null;
      const numKeys = ['timestamp', 'timestampSec', 'newsCandleTimeSec', 'unix', 'ts', 'epoch', 'timeSec', 'timeMs'];
      for (let i = 0; i < numKeys.length; i++) {
        const v = ev[numKeys[i]];
        if (typeof v === 'number' && v > 100000000) {
          return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
        }
      }
      if (typeof ev.time === 'number' && ev.time > 100000000) {
        return ev.time > 1e11 ? Math.floor(ev.time / 1000) : Math.floor(ev.time);
      }
      const dateStr = String(ev.dateISO ?? ev.date ?? ev.dateStr ?? ev.day ?? '').trim();
      const timeStr = String(ev.timeWIB ?? ev.timeWib ?? ev.wib ?? ev.time ?? ev.hour ?? '').trim();
      const ymdMatch = dateStr.match(/^(\d{4}-\d{2}-\d{2})/);
      if (ymdMatch) {
        const ymd = ymdMatch[1];
        const hmMatch = timeStr.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
        if (hmMatch) {
          let hh = parseInt(hmMatch[1], 10);
          const mm = hmMatch[2];
          const ampm = (hmMatch[3] || '').toLowerCase();
          if (ampm === 'pm' && hh < 12) hh += 12;
          if (ampm === 'am' && hh === 12) hh = 0;
          const hhStr = String(hh).padStart(2, '0');
          const tzOffset = ampm ? '-05:00' : '+07:00';
          const ms = Date.parse(`${ymd}T${hhStr}:${mm}:00${tzOffset}`);
          if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
        }
        const fallbackDateSec = parseEpochSec(dateStr);
        if (fallbackDateSec) return fallbackDateSec;
      }
      const strCandidates = [ev.datetime, ev.iso, ev.releaseTime, ev.timeWIB, ev.timeWib, ev.time, ev.dateISO, ev.date];
      for (let i = 0; i < strCandidates.length; i++) {
        const parsed = parseEpochSec(strCandidates[i]);
        if (parsed) return parsed;
      }
      return null;
    }

    function detectCoreNewsType(title, rawCode) {
      const __cUp = String(rawCode || '').toUpperCase().trim();
      if (__cUp === 'NFP') return 'NFP';
      if (__cUp === 'CPI') return 'CPI';
      if (__cUp === 'RATE' || __cUp === 'FOMC' || __cUp === 'FED' || __cUp === 'BUNGA') return 'FOMC';
      const s = String(title || '').toLowerCase();
      if (!s) return null;
      if (/non[-\s]?farm|nfp|payroll/.test(s)) return 'NFP';
      if (/\bcpi\b|consumer price|inflation/.test(s)) return 'CPI';
      if (/fomc|federal funds|fed funds|fed rate|interest rate|rate decision|rate statement|monetary policy|suku bunga|\bbunga\b|\bffr\b/.test(s)) return 'FOMC';
      return null;
    }

    function parseNum(v) {
      if (v === null || v === undefined) return null;
      const cleaned = String(v).replace(/[^0-9.\-+]/g, '');
      const n = parseFloat(cleaned);
      return Number.isFinite(n) ? n : null;
    }

    function analyzeThreeNews(payload) {
      const t0 = performance.now();
      const trades = Array.isArray(payload.trades) ? payload.trades : [];
      const rawEvents = [
        ...(Array.isArray(payload.events) ? payload.events : []),
        ...VERIFIED_2026_CORE_SCHEDULE
      ];

      const seenEvKeys = new Set();
      const coreEvents = [];
      for (let i = 0; i < rawEvents.length; i++) {
        const ev = rawEvents[i];
        const title = `${ev.category || ''} ${ev.title ?? ev.event ?? ev.name ?? ev.indicator ?? ''}`;
        const coreType = detectCoreNewsType(title, ev.code || ev.category);
        const sec = parseEventEpochSec(ev);
        if (coreType && sec) {
          // Deduplikasi per jenis berita dalam rentang 3 hari agar tidak ganda
          const dedupKey = `${coreType}|${Math.floor(sec / (3 * 86400))}`;
          if (seenEvKeys.has(dedupKey)) continue;
          seenEvKeys.add(dedupKey);

          const act = parseNum(ev.actual);
          const fc = parseNum(ev.forecast);
          let usdBias = null;
          if (act !== null && fc !== null && act !== fc) {
            usdBias = act > fc ? 'SELL' : 'BUY';
          }
          coreEvents.push({ sec, coreType, usdBias });
        }
      }
      coreEvents.sort((a, b) => a.sec - b.sec);

      const stats = {
        NFP: { key: 'NFP', label: '1. NFP (Non-Farm Payrolls)', total: 0, wins: 0, losses: 0, beCount: 0, grossProfit: 0, grossLoss: 0, netPnl: 0, netPips: 0, buyWins: 0, buyLosses: 0, buyTotal: 0, sellWins: 0, sellLosses: 0, sellTotal: 0, alignedWins: 0, alignedLosses: 0, alignedTotal: 0, counterWins: 0, counterLosses: 0, counterTotal: 0, maxLossStreak: 0, curLossStreak: 0 },
          CPI: { key: 'CPI', label: '2. CPI (Inflasi y/y & m/m)', total: 0, wins: 0, losses: 0, beCount: 0, grossProfit: 0, grossLoss: 0, netPnl: 0, netPips: 0, buyWins: 0, buyLosses: 0, buyTotal: 0, sellWins: 0, sellLosses: 0, sellTotal: 0, alignedWins: 0, alignedLosses: 0, alignedTotal: 0, counterWins: 0, counterLosses: 0, counterTotal: 0, maxLossStreak: 0, curLossStreak: 0 },
          FOMC: { key: 'FOMC', label: '3. Suku Bunga (FOMC / Fed)', total: 0, wins: 0, losses: 0, beCount: 0, grossProfit: 0, grossLoss: 0, netPnl: 0, netPips: 0, buyWins: 0, buyLosses: 0, buyTotal: 0, sellWins: 0, sellLosses: 0, sellTotal: 0, alignedWins: 0, alignedLosses: 0, alignedTotal: 0, counterWins: 0, counterLosses: 0, counterTotal: 0, maxLossStreak: 0, curLossStreak: 0 }
      };

      let nonCoreCount = 0;

      for (let i = 0; i < trades.length; i++) {
        const tr = trades[i];
        const pnl = Number(tr.pnl ?? tr.profit ?? 0) || 0;
        const pips = Number(tr.pips ?? 0) || 0;
        const isWin = pnl > 0;
        const isLoss = pnl < 0;
        const __dirCands = [tr.side, tr.type, tr.direction, tr.action, tr.dir];
        let dir = 'BUY';
        for (let __di = 0; __di < __dirCands.length; __di++) {
          const __u = String(__dirCands[__di] ?? '').toUpperCase();
          if (__u.includes('SELL') || __u === 'SHORT') { dir = 'SELL'; break; }
          if (__u.includes('BUY') || __u === 'LONG') { dir = 'BUY'; break; }
        }
        const entrySec = parseEpochSec(tr.entryTime ?? tr.openTime ?? tr.time ?? tr.timestamp);

        let matchedEv = null;
        const directTag = detectCoreNewsType(
          `${tr.catalyst || ''} ${tr.event || ''} ${tr.news || ''} ${tr.reason || ''} ${tr.note || ''}`
        );

        // Cocokkan transaksi dengan rilis NFP / CPI / FOMC terdekat (-12 jam pre-news s/d +120 jam / 5 hari pasca-rilis)
        if (entrySec && coreEvents.length) {
          let bestScore = Infinity;
          for (let j = 0; j < coreEvents.length; j++) {
            const diffHrs = (entrySec - coreEvents[j].sec) / 3600;
            if (diffHrs >= -12 && diffHrs <= 120) {
              const penalty = diffHrs < 0 ? Math.abs(diffHrs) * 4 : diffHrs;
              if (penalty < bestScore) {
                bestScore = penalty;
                matchedEv = coreEvents[j];
              }
            }
          }
        }

        const coreType = directTag || (matchedEv ? matchedEv.coreType : null);
        if (coreType && stats[coreType]) {
          const ns = stats[coreType];
          ns.total++;
          ns.netPnl += pnl;
          ns.netPips += pips;
          if (dir === 'BUY') {
            ns.buyTotal++;
            if (isWin) ns.buyWins++;
            else if (isLoss) ns.buyLosses++;
          } else {
            ns.sellTotal++;
            if (isWin) ns.sellWins++;
            else if (isLoss) ns.sellLosses++;
          }
          if (matchedEv && matchedEv.usdBias) {
            if (dir === matchedEv.usdBias) {
              ns.alignedTotal++;
              if (isWin) ns.alignedWins++;
              else if (isLoss) ns.alignedLosses++;
            } else {
              ns.counterTotal++;
              if (isWin) ns.counterWins++;
              else if (isLoss) ns.counterLosses++;
            }
          }
          if (isWin) {
            ns.wins++;
            ns.grossProfit += pnl;
            ns.curLossStreak = 0;
          } else if (isLoss) {
            ns.losses++;
            ns.grossLoss += Math.abs(pnl);
            ns.curLossStreak++;
            if (ns.curLossStreak > ns.maxLossStreak) ns.maxLossStreak = ns.curLossStreak;
          } else {
            ns.beCount++;
            ns.curLossStreak = 0;
          }
        } else {
          nonCoreCount++;
        }
      }

      const list = ['NFP', 'CPI', 'FOMC'].map((k) => {
        const s = stats[k];
        const decided = s.wins + s.losses;
        const winRate = decided > 0 ? (s.wins / decided) * 100 : 0;
        const lossRate = decided > 0 ? (s.losses / decided) * 100 : 0;
        const winBarPct = s.total > 0 ? (s.wins / s.total) * 100 : 0;
        const lossBarPct = s.total > 0 ? (s.losses / s.total) * 100 : 0;
        const pf = s.grossLoss > 0 ? (s.grossProfit / s.grossLoss) : (s.grossProfit > 0 ? 99.9 : 0);
        return { ...s, decided, winRate, lossRate, winBarPct, lossBarPct, pf };
      });

      const profitable = list.filter((n) => n.wins > 0 && n.netPnl > 0);
      const losing = list.filter((n) => n.losses > 0 && n.netPnl < 0);
      const mostProfitable = [...profitable].sort((a, b) => (b.netPnl - a.netPnl) || (b.winRate - a.winRate) || (b.wins - a.wins))[0] || null;
      const mostLoss = [...losing].sort((a, b) => (a.netPnl - b.netPnl) || (b.lossRate - a.lossRate) || (b.losses - a.losses))[0] || null;

      return {
        elapsedMs: performance.now() - t0,
        indexedCoreEventsCount: coreEvents.length,
        totalTrades: trades.length,
        nonCoreCount,
        list,
        mostProfitable,
        mostLoss
      };
    }

    self.onmessage = function (e) {
      const { reqId, payload } = e.data || {};
      self.postMessage({ reqId, result: analyzeThreeNews(payload || {}) });
    };
  }

  function getThreeNewsWorker() {
    if (workerInstance) return workerInstance;
    try {
      const blob = new Blob([`(${threeNewsWorkerMain.toString()})();`], { type: 'application/javascript' });
      workerInstance = new Worker(URL.createObjectURL(blob));
      workerInstance.onmessage = (e) => {
        const { reqId, result } = e.data || {};
        const fn = pendingReqs.get(reqId);
        if (fn) {
          pendingReqs.delete(reqId);
          fn(result);
        }
      };
    } catch (_) {
      workerInstance = null;
    }
    return workerInstance;
  }

  function runWorker(payload) {
    const w = getThreeNewsWorker();
    if (!w) return Promise.resolve(null);
    return new Promise((resolve) => {
      const reqId = ++reqSeq;
      pendingReqs.set(reqId, resolve);
      w.postMessage({ reqId, payload });
    });
  }

  function ensureThreeNewsUI() {
    const ddEl = document.getElementById('statDD');
    const card = ddEl ? ddEl.closest('.card') : null;
    if (!card) return null;

    let box = document.getElementById('threeNewsOnlyContainer');
    if (!box) {
      box = document.createElement('div');
      box.id = 'threeNewsOnlyContainer';
      box.className = 'three-news-lab-box';
      box.innerHTML = `
        <div class="three-news-header-bar">
          <span class="three-news-header-title">📰 PERFORMA 3 BERITA UTAMA (UNTUNG / RUGI)</span>
          <button type="button" class="zl-mini-btn" id="threeNewsRefreshBtn">↻ Segarkan</button>
        </div>
        <div id="threeNewsContent"></div>
        <div class="zl-footer-bar">
          <span id="threeNewsMeta">⚡ IndexedDB + Worker Ready</span>
          <span>NFP • CPI • FOMC</span>
        </div>
      `;
      card.appendChild(box);
      document.getElementById('threeNewsRefreshBtn').onclick = () => refreshThreeNewsPanel();
    }
    return box;
  }

  function scheduleThreeNewsRefresh() {
    clearTimeout(threeNewsDebounceTimer);
    threeNewsDebounceTimer = setTimeout(() => {
      refreshThreeNewsPanel();
    }, 80);
  }
  window.__REFRESH_THREE_NEWS__ = scheduleThreeNewsRefresh;

  async function refreshThreeNewsPanel() {
    ensureThreeNewsUI();
    const contentEl = document.getElementById('threeNewsContent');
    const metaEl = document.getElementById('threeNewsMeta');
    if (!contentEl) return;

    const trades = getActiveSessionTrades();
    lastObservedThreeNewsSig = computeThreeNewsTradesSig(trades);
    enforceJournalDOM(trades);

    const events = await resolveVerifiedMacroEvents(trades);
    const res = await runWorker({ trades, events });
    if (!res) return;

    if (metaEl) {
      metaEl.textContent = `⚡ ${res.indexedCoreEventsCount} Jadwal 3-News (2007-2026) • ${res.elapsedMs.toFixed(1)}ms`;
    }

    if (!trades.length) {
      contentEl.innerHTML = `
        <div style="font-size:11px;color:#94a3b8;background:rgba(6,10,18,0.75);padding:10px;border-radius:8px;border:1px dashed rgba(148,163,184,0.25);">
          Belum ada transaksi selesai pada sesi ini. Lakukan backtest pada rilis <strong>NFP</strong>, <strong>CPI</strong>, atau <strong>Suku Bunga (FOMC)</strong> untuk melihat mana yang paling sering untung dan rugi.
        </div>
      `;
      return;
    }

    const best = res.mostProfitable;
    const worst = res.mostLoss;

    const verdictHtml = `
      <div class="fn-verdict-grid">
        <div class="fn-verdict-card" style="border-color:rgba(34,197,94,0.35);">
          <small>🏆 PALING SERING UNTUNG</small>
          <strong style="color:#34d399;">${best ? `${best.key} (${best.winRate.toFixed(0)}% WR)` : 'Belum Ada'}</strong>
          <span>${best ? `${best.wins}x Untung / ${best.losses}x Rugi (${best.netPnl >= 0 ? '+$' : '-$'}${Math.abs(best.netPnl).toFixed(0)})` : 'Belum ada berita profit'}</span>
        </div>
        <div class="fn-verdict-card" style="border-color:rgba(239,68,68,0.35);">
          <small>💀 PALING SERING RUGI</small>
          <strong style="color:#f87171;">${worst ? `${worst.key} (${worst.lossRate.toFixed(0)}% Loss)` : 'Belum Ada'}</strong>
          <span>${worst ? `${worst.losses}x Rugi / ${worst.wins}x Untung (${worst.netPnl >= 0 ? '+$' : '-$'}${Math.abs(worst.netPnl).toFixed(0)})` : 'Belum ada berita rugi'}</span>
        </div>
      </div>
    `;

    const cardsHtml = res.list.map((n) => {
      const hasData = n.total > 0;
      const winPct = hasData ? n.winRate : 0;
      const lossPct = hasData ? n.lossRate : 0;
      const netColor = n.netPnl > 0 ? '#34d399' : (n.netPnl < 0 ? '#f87171' : '#94a3b8');
      const badgeBg = n.netPnl > 0 ? 'rgba(34,197,94,0.18)' : (n.netPnl < 0 ? 'rgba(239,68,68,0.18)' : 'rgba(148,163,184,0.15)');

      const buyDec = n.buyWins + (n.buyLosses || 0);
      const sellDec = n.sellWins + (n.sellLosses || 0);
      const alignedDec = n.alignedWins + (n.alignedLosses || 0);
      const counterDec = n.counterWins + (n.counterLosses || 0);
      const buyWr = buyDec > 0 ? `${((n.buyWins / buyDec) * 100).toFixed(0)}% (${n.buyWins}/${buyDec})` : (n.buyTotal > 0 ? 'BE' : '-');
      const sellWr = sellDec > 0 ? `${((n.sellWins / sellDec) * 100).toFixed(0)}% (${n.sellWins}/${sellDec})` : (n.sellTotal > 0 ? 'BE' : '-');
      const macroAlignTxt = (n.alignedTotal + n.counterTotal) > 0
        ? `Searah Makro: ${alignedDec ? ((n.alignedWins / alignedDec) * 100).toFixed(0) + '%' : (n.alignedTotal ? 'BE' : '-')} | Melawan: ${counterDec ? ((n.counterWins / counterDec) * 100).toFixed(0) + '%' : (n.counterTotal ? 'BE' : '-')}`
        : `Max Loss Beruntun: ${n.maxLossStreak}x`;

      return `
        <div class="fn-news-card">
          <div class="fn-news-header">
            <span class="fn-news-title">${n.label} <span style="color:#94a3b8;font-weight:500;">(${n.total}x)</span></span>
            <span class="fn-news-badge" style="background:${badgeBg};color:${netColor};">
              ${n.netPnl >= 0 ? '+$' : '-$'}${Math.abs(n.netPnl).toFixed(2)}
            </span>
          </div>
          <div class="fn-dual-bar">
            <div class="fn-bar-win" style="width:${hasData ? (n.winBarPct ?? winPct) : 0}%;"></div>
              <div class="fn-bar-loss" style="width:${hasData ? (n.lossBarPct ?? lossPct) : 0}%;"></div>
          </div>
          <div class="fn-news-stats" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 10px;">
            <div style="white-space:nowrap;"><span style="color:#34d399;">UNTUNG:</span> ${n.wins}x (${winPct.toFixed(0)}%)</div>
            <div style="white-space:nowrap;"><span style="color:#f87171;">RUGI:</span> ${n.losses}x (${lossPct.toFixed(0)}%)</div>
            ${n.beCount > 0 ? `<div style="white-space:nowrap;"><span style="color:#fbbf24;">BE:</span> ${n.beCount}x</div>` : ''}
            <div style="white-space:nowrap;">PF: <strong>${n.pf.toFixed(2)}</strong></div>
          </div>
          <div class="fn-news-sub" style="display:flex;flex-direction:column;gap:2px;">
            <span>BUY WR: <strong>${buyWr}</strong> | SELL WR: <strong>${sellWr}</strong></span>
            <span>${macroAlignTxt}</span>
          </div>
        </div>
      `;
    }).join('');

    const footnoteHtml = res.nonCoreCount > 0
      ? `<div style="font-size:10px;color:#64748b;margin-top:4px;">Catatan: ${res.nonCoreCount} transaksi berada di luar jadwal rilis NFP, CPI, maupun FOMC.</div>`
      : '';

    contentEl.innerHTML = verdictHtml + cardsHtml + footnoteHtml;
  }

  if (typeof window.__SYNC_ISOLATED_ANALYTICS__ === 'function') {
    const prevSync = window.__SYNC_ISOLATED_ANALYTICS__;
    window.__SYNC_ISOLATED_ANALYTICS__ = function () {
      const out = prevSync.apply(this, arguments);
      enforceJournalDOM();
      refreshThreeNewsPanel();
      return out;
    };
  }

  function bootEngines() {
    enforceJournalDOM();
    refreshThreeNewsPanel();
    setTimeout(() => enforceJournalDOM(), 800);
    setTimeout(() => refreshThreeNewsPanel(), 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(bootEngines, 350));
  } else {
    setTimeout(bootEngines, 350);
  }
})();
