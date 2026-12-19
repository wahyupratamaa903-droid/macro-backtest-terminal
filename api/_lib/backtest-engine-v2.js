export const INSTRUMENTS = {
  XAUUSD: { code: 'XAUUSD', label: 'XAU/USD', dukascopy: 'XAU/USD', pipSize: 0.1, decimals: 2 },
  EURUSD: { code: 'EURUSD', label: 'EUR/USD', dukascopy: 'EUR/USD', pipSize: 0.0001, decimals: 5 }
};

export const TIMEFRAME_SEC = {
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H2: 7200,
  H4: 14400
};

export function resolveInstrument(raw) {
  const clean = String(raw || 'XAUUSD').toUpperCase().replace(/[^A-Z]/g, '');
  if (clean === 'EURUSD') return INSTRUMENTS.EURUSD;
  return INSTRUMENTS.XAUUSD;
}

export function resolveTimeframe(raw) {
  const key = String(raw || 'H4').toUpperCase().trim();
  if (key in TIMEFRAME_SEC) return { code: key, sec: TIMEFRAME_SEC[key] };
  return { code: 'H4', sec: TIMEFRAME_SEC.H4 };
}

function roundTo(val, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round(Number(val) * f) / f;
}

export function formatWibFromUtcSec(utcSec) {
  if (!utcSec || !Number.isFinite(Number(utcSec))) return '-';
  const d = new Date((Number(utcSec) + 7 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`;
}

export function parseMacroNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let str = String(raw).trim();
  if (!str || str === '-' || /^(nan|null|n\/a)$/i.test(str)) return null;

  let comparator = '';
  const cmpMatch = str.match(/^([<>]=?)\s*/);
  if (cmpMatch) {
    comparator = cmpMatch[1];
    str = str.slice(cmpMatch[0].length).trim();
  }

  let cleaned = str.replace(/[%$,\s]/g, '');
  let unit = '';
  const unitMatch = cleaned.match(/([kmb])$/i);
  if (unitMatch) {
    unit = unitMatch[1].toUpperCase();
    cleaned = cleaned.slice(0, -1);
  }

  const value = parseFloat(cleaned);
  if (!Number.isFinite(value)) return null;

  const mult = unit === 'B' ? 1e9 : unit === 'M' ? 1e6 : unit === 'K' ? 1e3 : 1;
  return { raw: String(raw).trim(), value, unit, mult, scaled: value * mult, comparator };
}

function normalizePairValues(a, b) {
  if ((a.unit && b.unit) || (!a.unit && !b.unit)) {
    return [a.scaled, b.scaled];
  }
  const oneWithUnit = a.unit ? a : b;
  const onePlain = a.unit ? b : a;
  const threshold = oneWithUnit.unit === 'B' ? 1e9 : oneWithUnit.unit === 'M' ? 1e6 : 1e3;
  if (Math.abs(onePlain.value) >= threshold) {
    return [a.scaled, b.scaled];
  }
  return [a.value, b.value];
}

export function evaluateEventBias(event, compareMode = 'PREVIOUS') {
  const wantForecast = String(compareMode || 'PREVIOUS').toUpperCase() === 'FORECAST';
  const fcstParsed = wantForecast ? parseMacroNumber(event.forecast) : null;
  const usedBaseLabel = fcstParsed ? 'Forecast' : 'Previous';
  const baseParsed = fcstParsed || parseMacroNumber(event.previous);
  const actParsed = parseMacroNumber(event.actual);

  if (!baseParsed || !actParsed) {
    return { newsDirection: 'UNKNOWN', rawBias: 'FLAT', baseNum: null, actNum: null, usedBaseLabel };
  }

  const [actVal, baseVal] = normalizePairValues(actParsed, baseParsed);
  const diff = actVal - baseVal;

  if (Math.abs(diff) < 1e-9) {
    return { newsDirection: 'TETAP', rawBias: 'FLAT', baseNum: baseVal, actNum: actVal, usedBaseLabel };
  }
  // Actual > Previous/Forecast => USD Menguat => SELL (XAUUSD & EURUSD)
  if (diff > 0) {
    return { newsDirection: 'MENGUAT', rawBias: 'SELL', baseNum: baseVal, actNum: actVal, usedBaseLabel };
  }
  // Actual < Previous/Forecast => USD Melemah => BUY (XAUUSD & EURUSD)
  return { newsDirection: 'MELEMAH', rawBias: 'BUY', baseNum: baseVal, actNum: actVal, usedBaseLabel };
}

export function classifyMacroCode(ev) {
  const c = String(ev.code || ev.category || '').toUpperCase().trim();
  if (c === 'NFP') return 'NFP';
  if (c === 'CPI') return 'CPI';
  if (c === 'BUNGA' || c === 'FOMC' || c === 'RATE' || c === 'FED') return 'FOMC';
  const s = `${ev.code || ''} ${ev.indicator || ''} ${ev.event || ''} ${ev.title || ''}`.toUpperCase();
  if (/\bNFP\b|NON-FARM|NONFARM/.test(s)) return 'NFP';
  if (/\bCPI\b|CONSUMER PRICE/.test(s)) return 'CPI';
  if (/\bFOMC\b|FEDERAL FUNDS|FED FUNDS|INTEREST RATE|SUKU BUNGA|\bBUNGA\b|\bFFR\b/.test(s)) return 'FOMC';
  return 'OTHER';
}

export function parseEventUtcSec(ev) {
  const datePart = String(ev.dateISO || '').trim() ||
    (ev.year && ev.monthIndex && ev.day
      ? `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}-${String(ev.day).padStart(2, '0')}`
      : '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return 0;
  const rawTime = String(ev.timeWIB || '19:30').replace(/\s*WIB/i, '').replace('.', ':').trim();
  const m = rawTime.match(/^(\d{1,2}):(\d{2})/);
  const hh = m ? Number(m[1]) : 19;
  const mm = m ? Number(m[2]) : 30;
  const [y, mo, d] = datePart.split('-').map(Number);
  return Math.floor(Date.UTC(y, mo - 1, d, hh - 7, mm, 0) / 1000);
}

function scoreEventQuality(ev) {
    const hasVal = (v) => v !== null && v !== undefined && String(v).trim() !== '' && String(v).trim() !== '-';
    const title = String(ev.event || ev.title || '').trim().toUpperCase();
    const source = String(ev.source || '');
    let s = 0;
    if (/FOREX\s*FACTORY/i.test(source) && hasVal(ev.actual)) s += 20;
    if (ev.importance !== undefined && ev.importance !== null) {
      const imp = Number(ev.importance);
      if (imp >= 1) s += 4;
      else if (imp < 0) s -= 10;
    }
    if (/NON-FARM|NONFARM|CPI Y\/Y|FED FUNDS|FEDERAL FUNDS/.test(title)) s += 6;
    if (title.length > 6 && !/^(NFP|CPI|BUNGA|FOMC)$/.test(title)) s += 4;
    if (hasVal(ev.actual)) s += 3;
    if (hasVal(ev.forecast)) s += 2;
    if (hasVal(ev.previous)) s += 2;
    return s;
  }

export function dedupeMacroEvents(events, windowHours = 48) {
  const windowSec = windowHours * 3600;
  const core = [];
  for (const ev of events || []) {
    if (!ev) continue;
    const code = classifyMacroCode(ev);
    if (!['NFP', 'CPI', 'FOMC'].includes(code)) continue;
    const newsUtcSec = parseEventUtcSec(ev);
    if (!newsUtcSec) continue;
    const d = new Date((newsUtcSec + 7 * 3600) * 1000);
    const year = ev.year || d.getUTCFullYear();
    const monthIndex = ev.monthIndex || (d.getUTCMonth() + 1);
    const ymKey = `${year}-${String(monthIndex).padStart(2, '0')}`;
    core.push({ ...ev, code, newsUtcSec, year, monthIndex, ymKey, _score: scoreEventQuality(ev) });
  }

  core.sort((a, b) => a.newsUtcSec - b.newsUtcSec || b._score - a._score);

  const kept = [];
  for (const ev of core) {
    const dupIdx = kept.findIndex(
      (k) => k.code === ev.code && Math.abs(k.newsUtcSec - ev.newsUtcSec) <= windowSec
    );
    if (dupIdx === -1) {
      kept.push(ev);
    } else if (ev._score > kept[dupIdx]._score) {
      kept[dupIdx] = ev;
    }
  }
  return kept.sort((a, b) => a.newsUtcSec - b.newsUtcSec);
}

export function aggregateBars(bars, targetSec) {
  if (!Array.isArray(bars) || !bars.length) return [];
  const buckets = new Map();
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  for (const b of sorted) {
    const bucketTime = Math.floor(b.time / targetSec) * targetSec;
    const cur = buckets.get(bucketTime);
    if (!cur) {
      buckets.set(bucketTime, {
        time: bucketTime,
        closeTime: bucketTime + targetSec,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close
      });
    } else {
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function normalizeCandlesUtc(candles, tfSec) {
  const map = new Map();
  for (const c of candles || []) {
    if (!c) continue;
    let time = 0;
    let o, h, l, cl;
    if (Array.isArray(c) && c.length >= 5) {
      const rawT = Number(c[0]);
      time = rawT > 1e11 ? Math.floor(rawT / 1000) : Math.floor(rawT);
      o = Number(c[1]); h = Number(c[2]); l = Number(c[3]); cl = Number(c[4]);
    } else {
      const rawT = c.openTime ?? (c.timeWibSec != null ? Number(c.timeWibSec) - 7 * 3600 : c.time);
      const nT = Number(rawT);
      time = nT > 1e11 ? Math.floor(nT / 1000) : Math.floor(nT);
      o = Number(c.open ?? c.o); h = Number(c.high ?? c.h); l = Number(c.low ?? c.l); cl = Number(c.close ?? c.c);
    }
    if (!Number.isFinite(time) || time <= 0 || [o, h, l, cl].some((v) => !Number.isFinite(v) || v <= 0)) continue;
    map.set(time, {
      time,
      closeTime: time + tfSec,
      open: o,
      high: Math.max(o, h, l, cl),
      low: Math.min(o, h, l, cl),
      close: cl
    });
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

function computeEmaSeries(candles, period) {
  const out = new Array(candles.length).fill(null);
  if (period < 1 || !candles.length) return out;
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  out[0] = ema;
  for (let i = 1; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeAtrSeries(candles, period) {
  const out = new Array(candles.length).fill(null);
  if (period < 1 || candles.length < 2) return out;
  const trs = new Array(candles.length).fill(0);
  trs[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const prevC = candles[i - 1].close;
    const c = candles[i];
    trs[i] = Math.max(c.high - c.low, Math.abs(c.high - prevC), Math.abs(c.low - prevC));
  }
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += trs[i];
    if (i >= period) sum -= trs[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function candleColor(bar) {
  if (bar.close > bar.open) return 'BULL';
  if (bar.close < bar.open) return 'BEAR';
  return 'DOJI';
}

function applyBiasRules(events, config) {
  const { compareMode, initialBias, fallbackOnFlat, monthlyMajorityFilter } = config;
  const out = [];
  let lastResolvedBias = initialBias;
  let prevMonthDominant = initialBias;
  let currentYm = '';
  let buyVotes = 0;
  let sellVotes = 0;
  let orderInMonth = 0;
  const monthTotals = new Map();
  for (const ev of events) monthTotals.set(ev.ymKey, (monthTotals.get(ev.ymKey) || 0) + 1);

  for (const ev of events) {
    if (ev.ymKey !== currentYm) {
      if (currentYm) {
        if (buyVotes > sellVotes) prevMonthDominant = 'BUY';
        else if (sellVotes > buyVotes) prevMonthDominant = 'SELL';
      }
      currentYm = ev.ymKey;
      buyVotes = 0;
      sellVotes = 0;
      orderInMonth = 0;
    }
    orderInMonth += 1;

    const evalRes = evaluateEventBias(ev, compareMode);
    if (evalRes.rawBias === 'BUY') buyVotes += 1;
    if (evalRes.rawBias === 'SELL') sellVotes += 1;

    let effectiveBias = null;
    let ruleApplied = 'RAW_SIGNAL';

    if (monthlyMajorityFilter) {
      if (buyVotes >= 2 && buyVotes > sellVotes) {
        effectiveBias = 'BUY';
        ruleApplied = evalRes.rawBias === 'SELL' ? 'OVERRIDE_2_OF_3' : 'MAJORITY_2_OF_3';
      } else if (sellVotes >= 2 && sellVotes > buyVotes) {
        effectiveBias = 'SELL';
        ruleApplied = evalRes.rawBias === 'BUY' ? 'OVERRIDE_2_OF_3' : 'MAJORITY_2_OF_3';
      } else if (evalRes.rawBias === 'BUY' || evalRes.rawBias === 'SELL') {
        effectiveBias = evalRes.rawBias;
        ruleApplied = 'SINGLE_NEWS_SIGNAL';
      } else if (buyVotes > sellVotes) {
        effectiveBias = 'BUY';
        ruleApplied = 'HOLD_CURRENT_LEAD';
      } else if (sellVotes > buyVotes) {
        effectiveBias = 'SELL';
        ruleApplied = 'HOLD_CURRENT_LEAD';
      } else {
        effectiveBias = prevMonthDominant;
        ruleApplied = 'FALLBACK_PREV_MONTH';
      }
    } else if (evalRes.rawBias === 'BUY' || evalRes.rawBias === 'SELL') {
      effectiveBias = evalRes.rawBias;
      ruleApplied = 'RAW_SIGNAL';
    } else if (fallbackOnFlat === 'PREV_BIAS') {
      effectiveBias = lastResolvedBias;
      ruleApplied = 'FALLBACK_PREV_BIAS';
    } else {
      effectiveBias = null;
      ruleApplied = 'SKIP_FLAT';
    }

    if (effectiveBias) lastResolvedBias = effectiveBias;

    out.push({
      ...ev,
      orderInMonth,
      totalInMonth: monthTotals.get(ev.ymKey) || 1,
      monthScore: `${buyVotes}B-${sellVotes}S`,
      newsDirection: evalRes.newsDirection,
      rawBias: evalRes.rawBias,
      usedBaseLabel: evalRes.usedBaseLabel,
      effectiveBias,
      ruleApplied
    });
  }
  return out;
}

function findConfirmationSetup(ev, nextNewsUtcSec, candles, config) {
  const { maxWaitBars, cancelOnNextNews } = config;
  const newsIdx = candles.findIndex((c) => c.closeTime > ev.newsUtcSec);
  if (newsIdx === -1) return { status: 'NO_FUTURE_CANDLE', newsIdx: -1 };

  const confirmColor = ev.effectiveBias === 'BUY' ? 'BULL' : 'BEAR';
  const pullbackColor = ev.effectiveBias === 'BUY' ? 'BEAR' : 'BULL';

  let cancelIdx = candles.length;
  if (cancelOnNextNews && nextNewsUtcSec > ev.newsUtcSec) {
    const nextIdx = candles.findIndex((c) => c.closeTime > nextNewsUtcSec);
    if (nextIdx > newsIdx) cancelIdx = nextIdx;
  }
  const nc = candleColor(candles[newsIdx]);
  let stage = 'WAIT_NEWS_DIRECTION';
  let pullbackIdx = -1;
  let impulseIdx = -1;

  if (nc === confirmColor) {
    stage = 'WAIT_PULLBACK';
    impulseIdx = newsIdx;
  } else if (nc === pullbackColor) {
    stage = 'WAIT_CONFIRM';
    pullbackIdx = newsIdx;
  }

  let barsCounted = 0;
  let lastCheckedIdx = newsIdx;
  for (let i = newsIdx + 1; i < cancelIdx; i++) {
    lastCheckedIdx = i;
    const cc = candleColor(candles[i]);
    if (cc === 'DOJI') {
        barsCounted += 1;
        if (maxWaitBars > 0 && barsCounted >= maxWaitBars) break;
        continue;
      }
    barsCounted += 1;

    if (stage === 'WAIT_NEWS_DIRECTION') {
      if (cc === confirmColor) {
        stage = 'WAIT_PULLBACK';
        impulseIdx = i;
      } else {
        stage = 'WAIT_CONFIRM';
        pullbackIdx = i;
      }
    } else if (stage === 'WAIT_PULLBACK') {
      if (cc === pullbackColor) {
        stage = 'WAIT_CONFIRM';
        pullbackIdx = i;
      }
    } else if (stage === 'WAIT_CONFIRM') {
      if (cc === confirmColor) {
        return {
          status: 'CONFIRMED',
          newsIdx,
          impulseIdx,
          pullbackIdx,
          entryIdx: i,
          barsWaited: i - newsIdx
        };
      }
    }
    if (maxWaitBars > 0 && barsCounted >= maxWaitBars) break;
  }

  const expiredByWait = maxWaitBars > 0 && barsCounted >= maxWaitBars;
  const expiredByNews = !expiredByWait && cancelOnNextNews && cancelIdx < candles.length && lastCheckedIdx >= cancelIdx - 1;
  return {
    status: expiredByWait ? 'EXPIRED_MAX_WAIT' : (expiredByNews ? 'EXPIRED_NEXT_NEWS' : 'PENDING_CONFIRM'),
    newsIdx,
    impulseIdx,
    pullbackIdx,
    entryIdx: -1,
    barsWaited: Math.max(0, lastCheckedIdx - newsIdx)
  };
}

function getM1Slice(m1Map, bar) {
  if (!m1Map || !bar) return [];
  const raw = typeof m1Map.get === 'function' ? m1Map.get(bar.time) : m1Map[bar.time];
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const endSec = bar.closeTime || (bar.time + 14400);
  return raw.filter((b) => b && b.time >= bar.time && b.time < endSec).sort((a, b) => a.time - b.time);
}

function resolveBarWithM1(m1Bars, levels, ctx) {
  const { isBuy, origSlPrice, tpPrice, beTriggerPrice, beStopPrice, autoBe } = levels;
  let simBe = ctx.beTriggered;
  let simBeIdx = ctx.beIdx;
  let currentSl = ctx.currentSl;

  for (let k = 0; k < m1Bars.length; k++) {
    const mb = m1Bars[k];
    if (!simBe) {
      const mSl = isBuy ? mb.low <= origSlPrice : mb.high >= origSlPrice;
      const mTp = isBuy ? mb.high >= tpPrice : mb.low <= tpPrice;
      const mBe = autoBe && (isBuy ? mb.high >= beTriggerPrice : mb.low <= beTriggerPrice);
      const mBeStop = autoBe && (isBuy ? mb.low <= beStopPrice : mb.high >= beStopPrice);

      if (mSl && !mTp && !mBe) {
        return { done: true, outcome: 'LOSS', exitPrice: origSlPrice, slPrice: origSlPrice, beTriggered: false, beIdx: -1, res: 'M1' };
      }
      if (mTp && !mSl && !(mBe && mBeStop)) {
        return { done: true, outcome: 'WIN', exitPrice: tpPrice, slPrice: origSlPrice, beTriggered: false, beIdx: -1, res: 'M1' };
      }
      if ((mSl && mTp) || (mSl && mBe) || (mBe && mBeStop)) {
        if (mSl) {
          return { done: true, outcome: 'LOSS', exitPrice: origSlPrice, slPrice: origSlPrice, beTriggered: false, beIdx: -1, res: 'M1_TIE_CONSERVATIVE' };
        }
        return { done: true, outcome: 'BE', exitPrice: beStopPrice, slPrice: beStopPrice, beTriggered: true, beIdx: ctx.barIdx, res: 'M1_TIE_CONSERVATIVE' };
      }
      if (mBe) {
        simBe = true;
        simBeIdx = ctx.barIdx;
        currentSl = beStopPrice;
      }
    } else {
      const mBeStop = isBuy ? mb.low <= beStopPrice : mb.high >= beStopPrice;
      const mTp = isBuy ? mb.high >= tpPrice : mb.low <= tpPrice;
      if (mBeStop && mTp) {
        return { done: true, outcome: 'BE', exitPrice: beStopPrice, slPrice: beStopPrice, beTriggered: true, beIdx: simBeIdx, res: 'M1_TIE_CONSERVATIVE' };
      }
      if (mBeStop) {
        return { done: true, outcome: 'BE', exitPrice: beStopPrice, slPrice: beStopPrice, beTriggered: true, beIdx: simBeIdx, res: 'M1' };
      }
      if (mTp) {
        return { done: true, outcome: 'WIN', exitPrice: tpPrice, slPrice: beStopPrice, beTriggered: true, beIdx: simBeIdx, res: 'M1' };
      }
    }
  }
  return { done: false, beTriggered: simBe, beIdx: simBeIdx, currentSl, res: 'M1' };
}

function resolveTradeOutcome(entryIdx, side, entryPrice, candles, inst, config) {
  const { slPips, tpPips, autoBe, beTriggerR, beOffsetPips, intrabarMode } = config;
  const intrabarCtx = config._intrabarCtx || null;
  const isBuy = side === 'BUY';
  const slDist = slPips * inst.pipSize;
  const tpDist = tpPips * inst.pipSize;

  const origSlPrice = roundTo(isBuy ? entryPrice - slDist : entryPrice + slDist, inst.decimals);
  const tpPrice = roundTo(isBuy ? entryPrice + tpDist : entryPrice - tpDist, inst.decimals);
  const beTriggerPrice = roundTo(isBuy ? entryPrice + slDist * beTriggerR : entryPrice - slDist * beTriggerR, inst.decimals);
  const beStopPrice = roundTo(isBuy ? entryPrice + beOffsetPips * inst.pipSize : entryPrice - beOffsetPips * inst.pipSize, inst.decimals);

  let beTriggered = false;
  let beIdx = -1;
  let currentSl = origSlPrice;

  // Strictly start at entryIdx + 1 (zero look-ahead on confirmation candle itself)
  for (let i = entryIdx + 1; i < candles.length; i++) {
    const bar = candles[i];
    if (!beTriggered) {
      const hitOrigSl = isBuy ? bar.low <= origSlPrice : bar.high >= origSlPrice;
      const hitTp = isBuy ? bar.high >= tpPrice : bar.low <= tpPrice;
      const hitBe = autoBe && (isBuy ? bar.high >= beTriggerPrice : bar.low <= beTriggerPrice);
      const hitBeStop = autoBe && (isBuy ? bar.low <= beStopPrice : bar.high >= beStopPrice);

      if (intrabarMode === 'M1_DRILLDOWN' && ((hitOrigSl && hitTp) || (hitOrigSl && hitBe) || (hitBe && hitBeStop))) {
        const m1Bars = getM1Slice(intrabarCtx?.m1Map, bar);
        if (m1Bars.length > 0) {
          const m1Res = resolveBarWithM1(
            m1Bars,
            { isBuy, origSlPrice, tpPrice, beTriggerPrice, beStopPrice, autoBe },
            { beTriggered, beIdx, currentSl, barIdx: i }
          );
          if (m1Res.done) {
            if (intrabarCtx) {
              if (m1Res.res === 'M1') intrabarCtx.m1ResolvedBars += 1;
              else intrabarCtx.m1TieBars += 1;
            }
            return {
              outcome: m1Res.outcome, exitIdx: i, exitPrice: m1Res.exitPrice,
              pipsResult: m1Res.outcome === 'WIN' ? tpPips : (m1Res.outcome === 'BE' ? beOffsetPips : -slPips),
              floatingPips: 0, origSlPrice, slPrice: m1Res.slPrice, tpPrice, beTriggerPrice,
              beTriggered: m1Res.beTriggered, beIdx: m1Res.beIdx, durationBars: i - entryIdx,
              intrabarResolution: m1Res.res
            };
          }
          if (!(hitOrigSl || hitTp)) {
            if (intrabarCtx) intrabarCtx.m1ResolvedBars += 1;
            beTriggered = m1Res.beTriggered;
            beIdx = m1Res.beIdx;
            currentSl = m1Res.currentSl;
            continue;
          }
          if (intrabarCtx) intrabarCtx.fallbackBars += 1;
        } else if (intrabarCtx) {
          intrabarCtx.ambiguousTimes.add(bar.time);
          intrabarCtx.fallbackBars += 1;
        }
      }

      if (intrabarMode === 'CONSERVATIVE' || intrabarMode === 'M1_DRILLDOWN') {
        if (hitOrigSl) {
          return {
            outcome: 'LOSS', exitIdx: i, exitPrice: origSlPrice, pipsResult: -slPips,
            floatingPips: 0, origSlPrice, slPrice: origSlPrice, tpPrice, beTriggerPrice,
            beTriggered: false, beIdx: -1, durationBars: i - entryIdx
          };
        }
        if (hitTp) {
          return {
            outcome: 'WIN', exitIdx: i, exitPrice: tpPrice, pipsResult: tpPips,
            floatingPips: 0, origSlPrice, slPrice: origSlPrice, tpPrice, beTriggerPrice,
            beTriggered: false, beIdx: -1, durationBars: i - entryIdx
          };
        }
        if (hitBe) {
          beTriggered = true;
          beIdx = i;
          currentSl = beStopPrice;
        }
      } else {
        const favorFirst = isBuy ? bar.close >= bar.open : bar.close <= bar.open;
        if (hitOrigSl && !favorFirst) {
          return {
            outcome: 'LOSS', exitIdx: i, exitPrice: origSlPrice, pipsResult: -slPips,
            floatingPips: 0, origSlPrice, slPrice: origSlPrice, tpPrice, beTriggerPrice,
            beTriggered: false, beIdx: -1, durationBars: i - entryIdx
          };
        }
        if (hitTp && (favorFirst || !hitOrigSl)) {
          return {
            outcome: 'WIN', exitIdx: i, exitPrice: tpPrice, pipsResult: tpPips,
            floatingPips: 0, origSlPrice, slPrice: origSlPrice, tpPrice, beTriggerPrice,
            beTriggered: false, beIdx: -1, durationBars: i - entryIdx
          };
        }
        if (hitBe) {
          beTriggered = true;
          beIdx = i;
          currentSl = beStopPrice;
        } else if (hitOrigSl) {
          return {
            outcome: 'LOSS', exitIdx: i, exitPrice: origSlPrice, pipsResult: -slPips,
            floatingPips: 0, origSlPrice, slPrice: origSlPrice, tpPrice, beTriggerPrice,
            beTriggered: false, beIdx: -1, durationBars: i - entryIdx
          };
        }
      }
    } else {
      const hitBeStop = isBuy ? bar.low <= beStopPrice : bar.high >= beStopPrice;
      const hitTp = isBuy ? bar.high >= tpPrice : bar.low <= tpPrice;

      if (intrabarMode === 'M1_DRILLDOWN' && hitBeStop && hitTp) {
        const m1Bars = getM1Slice(intrabarCtx?.m1Map, bar);
        if (m1Bars.length > 0) {
          const m1Res = resolveBarWithM1(
            m1Bars,
            { isBuy, origSlPrice, tpPrice, beTriggerPrice, beStopPrice, autoBe },
            { beTriggered, beIdx, currentSl, barIdx: i }
          );
          if (m1Res.done) {
            if (intrabarCtx) {
              if (m1Res.res === 'M1') intrabarCtx.m1ResolvedBars += 1;
              else intrabarCtx.m1TieBars += 1;
            }
            return {
              outcome: m1Res.outcome, exitIdx: i, exitPrice: m1Res.exitPrice,
              pipsResult: m1Res.outcome === 'WIN' ? tpPips : beOffsetPips,
              floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
              beTriggered: true, beIdx, durationBars: i - entryIdx,
              intrabarResolution: m1Res.res
            };
          }
          if (intrabarCtx) intrabarCtx.fallbackBars += 1;
        } else if (intrabarCtx) {
          intrabarCtx.ambiguousTimes.add(bar.time);
          intrabarCtx.fallbackBars += 1;
        }
      }

      if (intrabarMode === 'CONSERVATIVE' || intrabarMode === 'M1_DRILLDOWN') {
        if (hitBeStop) {
          return {
            outcome: 'BE', exitIdx: i, exitPrice: beStopPrice, pipsResult: beOffsetPips,
            floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
            beTriggered: true, beIdx, durationBars: i - entryIdx
          };
        }
        if (hitTp) {
          return {
            outcome: 'WIN', exitIdx: i, exitPrice: tpPrice, pipsResult: tpPips,
            floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
            beTriggered: true, beIdx, durationBars: i - entryIdx
          };
        }
      } else {
        const favorFirst = isBuy ? bar.close >= bar.open : bar.close <= bar.open;
        if (hitBeStop && hitTp) {
          return favorFirst
            ? {
                outcome: 'WIN', exitIdx: i, exitPrice: tpPrice, pipsResult: tpPips,
                floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
                beTriggered: true, beIdx, durationBars: i - entryIdx
              }
            : {
                outcome: 'BE', exitIdx: i, exitPrice: beStopPrice, pipsResult: beOffsetPips,
                floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
                beTriggered: true, beIdx, durationBars: i - entryIdx
              };
        }
        if (hitBeStop) {
          return {
            outcome: 'BE', exitIdx: i, exitPrice: beStopPrice, pipsResult: beOffsetPips,
            floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
            beTriggered: true, beIdx, durationBars: i - entryIdx
          };
        }
        if (hitTp) {
          return {
            outcome: 'WIN', exitIdx: i, exitPrice: tpPrice, pipsResult: tpPips,
            floatingPips: 0, origSlPrice, slPrice: beStopPrice, tpPrice, beTriggerPrice,
            beTriggered: true, beIdx, durationBars: i - entryIdx
          };
        }
      }
    }
  }

  const lastBar = candles[candles.length - 1];
  const floatingPips = lastBar
    ? roundTo(((isBuy ? lastBar.close - entryPrice : entryPrice - lastBar.close) / inst.pipSize), 1)
    : 0;
  return {
    outcome: 'OPEN',
    exitIdx: -1,
    exitPrice: null,
    pipsResult: 0,
    floatingPips,
    lastMarkPrice: lastBar ? roundTo(lastBar.close, inst.decimals) : null,
    origSlPrice,
    slPrice: currentSl,
    tpPrice,
    beTriggerPrice,
    beTriggered,
    beIdx,
    durationBars: Math.max(0, candles.length - 1 - entryIdx)
  };
}

function summarizeGroup(closedTrades, openTrades) {
  const wins = closedTrades.filter((t) => t.outcome === 'WIN');
  const bes = closedTrades.filter((t) => t.outcome === 'BE');
  const losses = closedTrades.filter((t) => t.outcome === 'LOSS');

  const grossProfitPips = roundTo(
    closedTrades.reduce((s, t) => s + (t.pipsResult > 0 ? t.pipsResult : 0), 0), 1
  );
  const grossLossPips = roundTo(
    closedTrades.reduce((s, t) => s + (t.pipsResult < 0 ? Math.abs(t.pipsResult) : 0), 0), 1
  );
  const netPips = roundTo(closedTrades.reduce((s, t) => s + t.pipsResult, 0), 1);
  const closedCount = closedTrades.length;
  const decisiveCount = wins.length + losses.length;
  const winRate = closedCount > 0 ? roundTo((wins.length / closedCount) * 100, 1) : 0;
  const winRateExclBe = decisiveCount > 0 ? roundTo((wins.length / decisiveCount) * 100, 1) : 0;
  const nonLossRate = closedCount > 0 ? roundTo(((wins.length + bes.length) / closedCount) * 100, 1) : 0;
  const expectancyPips = closedCount > 0 ? roundTo(netPips / closedCount, 2) : 0;
  const profitFactor = grossLossPips > 0 ? roundTo(grossProfitPips / grossLossPips, 2) : null;
  const avgWinPips = wins.length > 0 ? roundTo(grossProfitPips / wins.length, 1) : 0;
  const avgLossPips = losses.length > 0 ? roundTo(grossLossPips / losses.length, 1) : 0;

  let equity = 0;
  let peak = 0;
  let maxDrawdownPips = 0;
  const eqOrder = [...closedTrades].sort((a, b) => (a.exitTimeSec || 0) - (b.exitTimeSec || 0));
  for (const t of eqOrder) {
    equity += t.pipsResult;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDrawdownPips) maxDrawdownPips = dd;
  }

  const unrealizedPips = roundTo(openTrades.reduce((s, t) => s + (t.floatingPips || 0), 0), 1);

  return {
    closedTrades: closedCount,
    openTrades: openTrades.length,
    wins: wins.length,
    beCount: bes.length,
    losses: losses.length,
    winRate,
    winRateExclBe,
    nonLossRate,
    grossProfitPips,
    grossLossPips,
    netPips,
    expectancyPips,
    profitFactor,
    avgWinPips,
    avgLossPips,
    maxDrawdownPips: roundTo(maxDrawdownPips, 1),
    unrealizedPips
  };
}

export function runBacktestV2(rawEvents, rawCandles, userConfig = {}) {
  const inst = resolveInstrument(userConfig.instrument);
  const tf = resolveTimeframe(userConfig.timeframe);

  const config = {
    instrument: inst.code,
    timeframe: tf.code,
    compareMode: String(userConfig.compareMode || 'PREVIOUS').toUpperCase() === 'FORECAST' ? 'FORECAST' : 'PREVIOUS',
    initialBias: String(userConfig.initialBias || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
    fallbackOnFlat: userConfig.fallbackOnFlat === 'SKIP' ? 'SKIP' : 'PREV_BIAS',
    monthlyMajorityFilter: Boolean(userConfig.monthlyMajorityFilter),
    catalystFilter: String(userConfig.catalystFilter || 'ALL').toUpperCase(),
    slPips: Math.max(1, Number(userConfig.slPips || (inst.code === 'EURUSD' ? 25 : 250))),
    tpPips: Math.max(1, Number(userConfig.tpPips || (inst.code === 'EURUSD' ? 50 : 500))),
    autoBe: userConfig.autoBe !== false,
    beTriggerR: Math.max(0.25, Number(userConfig.beTriggerR || 1)),
    beOffsetPips: Math.max(0, Number(userConfig.beOffsetPips || 0)),
    maxWaitBars: Math.max(0, Math.floor(Number(userConfig.maxWaitBars || 0))),
    cancelOnNextNews: userConfig.cancelOnNextNews !== false,
    positionPolicy: ['ALLOW_ALL', 'SINGLE_ACTIVE', 'NO_OPPOSITE', 'SAME_DIR_AFTER_BE'].includes(userConfig.positionPolicy)
      ? userConfig.positionPolicy
      : 'ALLOW_ALL',
    maxTradesPerMonth: Math.max(0, Math.floor(Number(userConfig.maxTradesPerMonth || 0))),
    intrabarMode: ['CONSERVATIVE', 'CANDLE_COLOR', 'M1_DRILLDOWN'].includes(userConfig.intrabarMode) ? userConfig.intrabarMode : 'CONSERVATIVE',
    trendFilter: {
      enabled: Boolean(userConfig.trendFilter?.enabled),
      emaPeriod: Math.max(5, Math.floor(Number(userConfig.trendFilter?.emaPeriod || 200)))
    },
    volatilityFilter: {
      enabled: Boolean(userConfig.volatilityFilter?.enabled),
      atrPeriod: Math.max(2, Math.floor(Number(userConfig.volatilityFilter?.atrPeriod || 14))),
      minAtrPips: Math.max(0, Number(userConfig.volatilityFilter?.minAtrPips || 0)),
      maxAtrPips: Math.max(0, Number(userConfig.volatilityFilter?.maxAtrPips || 0))
    },
    startYear: userConfig.startYear ? Number(userConfig.startYear) : null,
    endYear: userConfig.endYear ? Number(userConfig.endYear) : null,
    startUtcSec: userConfig.startUtcSec ? Number(userConfig.startUtcSec) : null,
    endUtcSec: userConfig.endUtcSec ? Number(userConfig.endUtcSec) : null
  };

  const intrabarCtx = {
    m1Map: userConfig.intrabarM1Map || null,
    ambiguousTimes: new Set(),
    m1ResolvedBars: 0,
    m1TieBars: 0,
    fallbackBars: 0
  };
  Object.defineProperty(config, '_intrabarCtx', { value: intrabarCtx, enumerable: false });

  const candles = normalizeCandlesUtc(rawCandles, tf.sec);
  const emaSeries = config.trendFilter.enabled ? computeEmaSeries(candles, config.trendFilter.emaPeriod) : null;
  const atrSeries = config.volatilityFilter.enabled ? computeAtrSeries(candles, config.volatilityFilter.atrPeriod) : null;

  const deduped = dedupeMacroEvents(rawEvents, 48);
  const biasedAll = applyBiasRules(deduped, config);

  const scopedEvents = biasedAll.filter((ev) => {
    if (config.startYear && ev.year < config.startYear) return false;
    if (config.endYear && ev.year > config.endYear) return false;
    if (config.startUtcSec && ev.newsUtcSec < config.startUtcSec) return false;
    if (config.endUtcSec && ev.newsUtcSec > config.endUtcSec) return false;
    if (config.catalystFilter !== 'ALL' && ev.code !== config.catalystFilter) return false;
    return true;
  });

  const pendingConfirmCandidates = [];
  const nonExecutedRecords = [];

  for (let i = 0; i < scopedEvents.length; i++) {
    const ev = scopedEvents[i];
    if (!ev.effectiveBias) {
      nonExecutedRecords.push({
        ...ev,
        tradeStatus: 'SKIPPED_FLAT',
        outcome: 'SKIPPED',
        pipsResult: 0,
        floatingPips: 0
      });
      continue;
    }

    const nextSameList = biasedAll.find((x) => x.newsUtcSec > ev.newsUtcSec);
    const nextNewsUtcSec = nextSameList ? nextSameList.newsUtcSec : 0;
    const setup = findConfirmationSetup(ev, nextNewsUtcSec, candles, config);

    if (setup.status !== 'CONFIRMED') {
      nonExecutedRecords.push({
        ...ev,
        newsCandleTimeSec: setup.newsIdx >= 0 ? candles[setup.newsIdx].time : null,
        newsCandleWIB: setup.newsIdx >= 0 ? formatWibFromUtcSec(candles[setup.newsIdx].time) : '-',
        tradeStatus: setup.status,
        outcome: setup.status === 'PENDING_CONFIRM' ? 'PENDING' : 'SKIPPED',
        barsWaited: setup.barsWaited || 0,
        pipsResult: 0,
        floatingPips: 0
      });
      continue;
    }

    pendingConfirmCandidates.push({ ev, setup });
  }

  // Chronological order by actual confirmation bar index
  pendingConfirmCandidates.sort((a, b) => a.setup.entryIdx - b.setup.entryIdx || a.ev.newsUtcSec - b.ev.newsUtcSec);

  const activePositions = [];
  const monthCounts = new Map();
  const executedRecords = [];

  for (const { ev, setup } of pendingConfirmCandidates) {
    const entryBar = candles[setup.entryIdx];
    const entryPrice = roundTo(entryBar.close, inst.decimals);
    const isBuy = ev.effectiveBias === 'BUY';

    // Remove closed positions on or before current entry bar
    for (let k = activePositions.length - 1; k >= 0; k--) {
      if (activePositions[k].outcome !== 'OPEN' && activePositions[k].exitIdx <= setup.entryIdx) {
        activePositions.splice(k, 1);
      }
    }

    let skipReason = null;
    if (config.trendFilter.enabled) {
      const emaVal = emaSeries[setup.entryIdx];
      if (setup.entryIdx + 1 < config.trendFilter.emaPeriod || emaVal === null) {
        skipReason = 'SKIPPED_TREND_WARMUP';
      } else if ((isBuy && entryBar.close <= emaVal) || (!isBuy && entryBar.close >= emaVal)) {
        skipReason = 'SKIPPED_TREND_FILTER';
      }
    }
    if (!skipReason && config.volatilityFilter.enabled) {
      const atrVal = atrSeries[setup.entryIdx];
      const atrPips = atrVal !== null ? atrVal / inst.pipSize : null;
      if (atrPips === null) {
        skipReason = 'SKIPPED_VOL_WARMUP';
      } else if (config.volatilityFilter.minAtrPips > 0 && atrPips < config.volatilityFilter.minAtrPips) {
        skipReason = 'SKIPPED_LOW_VOL';
      } else if (config.volatilityFilter.maxAtrPips > 0 && atrPips > config.volatilityFilter.maxAtrPips) {
        skipReason = 'SKIPPED_HIGH_VOL';
      }
    }
    if (!skipReason && config.maxTradesPerMonth > 0) {
      const cnt = monthCounts.get(ev.ymKey) || 0;
      if (cnt >= config.maxTradesPerMonth) skipReason = 'SKIPPED_MONTHLY_CAP';
    }
    if (!skipReason) {
      if (config.positionPolicy === 'SINGLE_ACTIVE' && activePositions.length > 0) {
        skipReason = 'SKIPPED_ACTIVE_POSITION';
      } else if (config.positionPolicy === 'NO_OPPOSITE' && activePositions.some((p) => p.side !== ev.effectiveBias)) {
        skipReason = 'SKIPPED_OPPOSITE_ACTIVE';
      } else if (config.positionPolicy === 'SAME_DIR_AFTER_BE') {
        if (activePositions.some((p) => p.side !== ev.effectiveBias)) {
          skipReason = 'SKIPPED_OPPOSITE_ACTIVE';
        } else if (activePositions.some((p) => p.side === ev.effectiveBias && (p.beIdx === -1 || p.beIdx > setup.entryIdx))) {
          skipReason = 'SKIPPED_SAME_DIR_NOT_BE';
        }
      }
    }

    if (skipReason) {
      nonExecutedRecords.push({
        ...ev,
        newsCandleTimeSec: candles[setup.newsIdx].time,
        newsCandleWIB: formatWibFromUtcSec(candles[setup.newsIdx].time),
        entryCandleTimeSec: entryBar.time,
        entryWIB: formatWibFromUtcSec(entryBar.closeTime),
        entryPrice,
        tradeStatus: skipReason,
        outcome: 'SKIPPED',
        barsWaited: setup.barsWaited,
        pipsResult: 0,
        floatingPips: 0
      });
      continue;
    }

    const res = resolveTradeOutcome(setup.entryIdx, ev.effectiveBias, entryPrice, candles, inst, config);
    monthCounts.set(ev.ymKey, (monthCounts.get(ev.ymKey) || 0) + 1);
    activePositions.push({
      side: ev.effectiveBias,
      entryIdx: setup.entryIdx,
      exitIdx: res.exitIdx,
      beIdx: res.beIdx,
      outcome: res.outcome
    });

    executedRecords.push({
      ...ev,
      instrument: inst.code,
      timeframe: tf.code,
      newsCandleTimeSec: candles[setup.newsIdx].time,
      newsCandleWIB: formatWibFromUtcSec(candles[setup.newsIdx].time),
      impulseCloseWIB: setup.impulseIdx >= 0 ? formatWibFromUtcSec(candles[setup.impulseIdx].closeTime) : '-',
      pullbackCloseWIB: setup.pullbackIdx >= 0 ? formatWibFromUtcSec(candles[setup.pullbackIdx].closeTime) : '-',
      entryCandleTimeSec: entryBar.time,
      entryCloseTimeSec: entryBar.closeTime,
      entryWIB: formatWibFromUtcSec(entryBar.closeTime),
      exitTimeSec: res.exitIdx >= 0 ? candles[res.exitIdx].time : null,
      exitCloseTimeSec: res.exitIdx >= 0 ? candles[res.exitIdx].closeTime : null,
      exitWIB: res.exitIdx >= 0 ? formatWibFromUtcSec(candles[res.exitIdx].closeTime) : 'Masih Berjalan',
      beTimeSec: res.beIdx >= 0 ? candles[res.beIdx].time : null,
      beWIB: res.beIdx >= 0 ? formatWibFromUtcSec(candles[res.beIdx].closeTime) : '-',
      entryPrice,
      origSlPrice: res.origSlPrice,
      slPrice: res.slPrice,
      tpPrice: res.tpPrice,
      beTriggerPrice: res.beTriggerPrice,
      beTriggered: res.beTriggered,
      exitPrice: res.exitPrice,
      lastMarkPrice: res.lastMarkPrice ?? null,
      durationBars: res.durationBars,
      barsWaited: setup.barsWaited,
      tradeStatus: 'EXECUTED',
      outcome: res.outcome,
      pipsResult: res.pipsResult,
      floatingPips: res.floatingPips
    });
  }

  const allRecords = [...executedRecords, ...nonExecutedRecords].sort((a, b) => a.newsUtcSec - b.newsUtcSec);
  const closedTrades = executedRecords.filter((t) => ['WIN', 'BE', 'LOSS'].includes(t.outcome));
  const openTrades = executedRecords.filter((t) => t.outcome === 'OPEN');
  const pendingSignals = nonExecutedRecords.filter((t) => t.outcome === 'PENDING').length;
  const skippedSignals = nonExecutedRecords.filter((t) => t.outcome === 'SKIPPED').length;

  const summary = {
    instrument: inst.code,
    timeframe: tf.code,
    pipSize: inst.pipSize,
    decimals: inst.decimals,
    totalSignals: allRecords.length,
    executedTrades: executedRecords.length,
    pendingSignals,
    skippedSignals,
    ...summarizeGroup(closedTrades, openTrades)
  };

  const years = [...new Set(executedRecords.map((t) => t.year))].sort((a, b) => a - b);
  const yearlyBreakdown = years.map((yr) => ({
    year: yr,
    ...summarizeGroup(
      closedTrades.filter((t) => t.year === yr),
      openTrades.filter((t) => t.year === yr)
    )
  }));

  const byCatalyst = ['NFP', 'CPI', 'FOMC'].map((code) => ({
    code,
    ...summarizeGroup(
      closedTrades.filter((t) => t.code === code),
      openTrades.filter((t) => t.code === code)
    )
  }));

  return {
    ambiguousBarTimes: [...intrabarCtx.ambiguousTimes].sort((a, b) => a - b),
    intrabarMeta: {
      mode: config.intrabarMode,
      ambiguousBars: intrabarCtx.ambiguousTimes.size,
      m1ResolvedBars: intrabarCtx.m1ResolvedBars,
      m1TieBars: intrabarCtx.m1TieBars,
      fallbackBars: intrabarCtx.fallbackBars
    },
    ok: true,
    timezone: 'UTC internal / WIB display (UTC+7)',
    config,
    summary,
    yearlyBreakdown,
    byCatalyst,
    trades: allRecords,
    chartCandles: candles
  };
}
