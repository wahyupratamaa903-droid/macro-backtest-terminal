import { XAU_H4_2010_2019 } from './xau-archive-2010-2019.js';
function parseNumericValue(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '-' || str.toLowerCase() === 'nan' || str.toLowerCase() === 'null') {
    return null;
  }
  const hasK = /k$/i.test(str);
  const hasM = /m$/i.test(str);
  const cleaned = str.replace(/[%$,kKmM\s]/g, '');
  const num = parseFloat(cleaned);
  if (Number.isNaN(num)) return null;
  return { raw: str, value: num, hasK, hasM };
}

export function evaluateRawNewsSignal(event, compareMode = 'PREVIOUS') {
  const baseRaw = compareMode === 'FORECAST' && event.forecast !== null && event.forecast !== undefined && String(event.forecast).trim() !== ''
    ? event.forecast
    : event.previous;

  const base = parseNumericValue(baseRaw);
  const act = parseNumericValue(event.actual);

  if (!base || !act) {
    return {
      newsDirection: 'UNKNOWN',
      rawGoldBias: 'FLAT',
      baseNum: null,
      actNum: null,
      usedBaseLabel: compareMode === 'FORECAST' ? 'Forecast' : 'Previous'
    };
  }

  let bVal = base.value;
  let aVal = act.value;

  if (base.hasK !== act.hasK) {
    if (base.hasK && Math.abs(aVal) >= 1000) bVal *= 1000;
    if (act.hasK && Math.abs(bVal) >= 1000) aVal *= 1000;
  }
  if (base.hasM !== act.hasM) {
    if (base.hasM && Math.abs(aVal) >= 1000000) bVal *= 1000000;
    if (act.hasM && Math.abs(bVal) >= 1000000) aVal *= 1000000;
  }

  const diff = aVal - bVal;
  if (Math.abs(diff) < 1e-9) {
    return {
      newsDirection: 'TETAP',
      rawGoldBias: 'FLAT',
      baseNum: bVal,
      actNum: aVal,
      usedBaseLabel: compareMode === 'FORECAST' ? 'Forecast' : 'Previous'
    };
  }

  // NFP / CPI / SUKU BUNGA MENGUAT -> GOLD MELEMAH (SELL)
  // NFP / CPI / SUKU BUNGA MELEMAH -> GOLD MENGUAT (BUY)
  if (diff > 0) {
    return {
      newsDirection: 'MENGUAT',
      rawGoldBias: 'SELL',
      baseNum: bVal,
      actNum: aVal,
      usedBaseLabel: compareMode === 'FORECAST' ? 'Forecast' : 'Previous'
    };
  }

  return {
    newsDirection: 'MELEMAH',
    rawGoldBias: 'BUY',
    baseNum: bVal,
    actNum: aVal,
    usedBaseLabel: compareMode === 'FORECAST' ? 'Forecast' : 'Previous'
  };
}

export function applyMonthlyStrategyRules(sortedEvents, initialPrevTrend = 'BUY', compareMode = 'PREVIOUS') {
  const monthGroups = new Map();
  for (const ev of sortedEvents) {
    const ymKey = `${ev.year}-${String(ev.monthIndex).padStart(2, '0')}`;
    if (!monthGroups.has(ymKey)) monthGroups.set(ymKey, []);
    monthGroups.get(ymKey).push(ev);
  }

  let prevMonthDominantTrend = initialPrevTrend;
  const enrichedEvents = [];

  for (const [ymKey, events] of monthGroups.entries()) {
    let buyVotes = 0;
    let sellVotes = 0;
    const prevMonthUsedForThisMonth = prevMonthDominantTrend;

    events.forEach((ev, idx) => {
      const evalRes = evaluateRawNewsSignal(ev, compareMode);

      if (evalRes.rawGoldBias === 'BUY') buyVotes += 1;
      if (evalRes.rawGoldBias === 'SELL') sellVotes += 1;

      let effectiveBias = null;
      let ruleApplied = 'NORMAL';
      let ruleDetail = '';

      if (buyVotes >= 2) {
        effectiveBias = 'BUY';
        if (evalRes.rawGoldBias === 'SELL') {
          ruleApplied = 'OVERRIDE_2_OF_3';
          ruleDetail = `Pantangan 2/3 aktif (BUY ${buyVotes}-${sellVotes}): sinyal SELL dikalahkan tren BUY bulanan`;
        } else if (evalRes.rawGoldBias === 'FLAT') {
          ruleApplied = 'MAJORITY_2_OF_3';
          ruleDetail = `Data TETAP, mengikuti mayoritas 2/3 bulan berjalan (BUY ${buyVotes}-${sellVotes})`;
        } else {
          ruleApplied = 'CONFIRMED_2_OF_3';
          ruleDetail = `Mayoritas 2/3 bulan berjalan terkonfirmasi BUY (${buyVotes}-${sellVotes})`;
        }
      } else if (sellVotes >= 2) {
        effectiveBias = 'SELL';
        if (evalRes.rawGoldBias === 'BUY') {
          ruleApplied = 'OVERRIDE_2_OF_3';
          ruleDetail = `Pantangan 2/3 aktif (SELL ${sellVotes}-${buyVotes}): sinyal BUY dikalahkan tren SELL bulanan`;
        } else if (evalRes.rawGoldBias === 'FLAT') {
          ruleApplied = 'MAJORITY_2_OF_3';
          ruleDetail = `Data TETAP, mengikuti mayoritas 2/3 bulan berjalan (SELL ${sellVotes}-${buyVotes})`;
        } else {
          ruleApplied = 'CONFIRMED_2_OF_3';
          ruleDetail = `Mayoritas 2/3 bulan berjalan terkonfirmasi SELL (${sellVotes}-${buyVotes})`;
        }
      } else {
        if (evalRes.rawGoldBias === 'BUY' || evalRes.rawGoldBias === 'SELL') {
          effectiveBias = evalRes.rawGoldBias;
          ruleApplied = idx === 0 ? 'FIRST_NEWS_SIGNAL' : 'SINGLE_NEWS_SIGNAL';
          ruleDetail = `Sinyal news vs ${evalRes.usedBaseLabel} (${evalRes.newsDirection} -> Gold ${effectiveBias}), skor ${buyVotes}B-${sellVotes}S`;
        } else {
          if (buyVotes === 0 && sellVotes === 0) {
            effectiveBias = prevMonthUsedForThisMonth;
            ruleApplied = 'FALLBACK_PREV_MONTH';
            ruleDetail = `Data TETAP di awal bulan: ambil tren terbanyak bulan lalu (${prevMonthUsedForThisMonth})`;
          } else if (buyVotes > sellVotes) {
            effectiveBias = 'BUY';
            ruleApplied = 'HOLD_CURRENT_LEAD';
            ruleDetail = `Data TETAP, ikuti keunggulan sementara bulan ini (BUY ${buyVotes}-${sellVotes})`;
          } else if (sellVotes > buyVotes) {
            effectiveBias = 'SELL';
            ruleApplied = 'HOLD_CURRENT_LEAD';
            ruleDetail = `Data TETAP, ikuti keunggulan sementara bulan ini (SELL ${sellVotes}-${buyVotes})`;
          } else {
            effectiveBias = prevMonthUsedForThisMonth;
            ruleApplied = 'TIE_FALLBACK_PREV_MONTH';
            ruleDetail = `Skor seri (${buyVotes}-${sellVotes}) & data TETAP: ambil tren terbanyak bulan lalu (${prevMonthUsedForThisMonth})`;
          }
        }
      }

      enrichedEvents.push({
        ...ev,
        ymKey,
        orderInMonth: idx + 1,
        totalInMonth: events.length,
        newsDirection: evalRes.newsDirection,
        rawGoldBias: evalRes.rawGoldBias,
        effectiveBias,
        ruleApplied,
        ruleDetail,
        monthScore: `${buyVotes}B - ${sellVotes}S`,
        prevMonthRef: prevMonthUsedForThisMonth
      });
    });

    if (buyVotes > sellVotes) {
      prevMonthDominantTrend = 'BUY';
    } else if (sellVotes > buyVotes) {
      prevMonthDominantTrend = 'SELL';
    }
  }

  return enrichedEvents;
}


// === AUTO BREAK-EVEN (1:1) & ENHANCED TELEMETRY ENGINE ===
function __normSec(val) {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
  }
  const s = String(val).trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ms = Date.parse(s.replace(/\s*WIB$/i, '+07:00').replace(' ', 'T'));
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

function __formatWibFromSec(sec) {
  if (!sec || !Number.isFinite(Number(sec))) return '';
  const d = new Date((Number(sec) + 7 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} WIB`;
}

export function applyAutoBreakEvenToSimulation(resultObj, candlesInput, options = {}) {
  if (!resultObj || typeof resultObj !== 'object') return resultObj;

  const autoBe = options.autoBe !== false && String(options.autoBe) !== '0' && String(options.autoBe) !== 'false';
  const slPipsDefault = Math.max(1, Number(options.slPips || resultObj.slPips || 200));
  const tpPipsDefault = Math.max(1, Number(options.tpPips || resultObj.tpPips || 400));
  const pipSize = 0.1;

  // Gabungkan arsip statis 2010-2019 + chartCandles dalam satuan detik yang seragam
  const rawCandles = Array.isArray(candlesInput) && candlesInput.length > 0
    ? candlesInput
    : (Array.isArray(resultObj.chartCandles) ? resultObj.chartCandles : []);

  const candleMap = new Map();
  if (typeof XAU_H4_2010_2019 !== 'undefined' && Array.isArray(XAU_H4_2010_2019)) {
    for (let i = 0; i < XAU_H4_2010_2019.length; i++) {
      const r = XAU_H4_2010_2019[i];
      const openSec = __normSec(r[0]);
      if (openSec > 0) {
        const wibSec = openSec + 7 * 3600;
        candleMap.set(wibSec, { time: wibSec, open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]) });
      }
    }
  }
  for (let i = 0; i < rawCandles.length; i++) {
    const c = rawCandles[i];
    if (!c) continue;
    const wibSec = c.timeWibSec
      ? __normSec(c.timeWibSec)
      : (c.openTime ? __normSec(c.openTime) + 7 * 3600 : __normSec(c.time ?? c.timestamp));
    if (wibSec > 0) {
      candleMap.set(wibSec, { time: wibSec, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) });
    }
  }
  const candles = Array.from(candleMap.values()).sort((a, b) => a.time - b.time);

  const rawTrades = Array.isArray(resultObj.trades) ? resultObj.trades : [];
  if (rawTrades.length === 0) return resultObj;

  const candleTimes = candles.map((c) => c.time);
  const findCandleIdx = (targetSec) => {
    let lo = 0, hi = candleTimes.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candleTimes[mid] >= targetSec) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return ans;
  };

  let wins = 0;
  let beCount = 0;
  let losses = 0;
  let netPips = 0;
  let executedCount = 0;

  const updatedTrades = rawTrades.map((tr) => {
    const item = Object.assign({}, tr);
    const statusStr = String(item.tradeStatus || item.status || '').toUpperCase();
    const entryPrice = Number(item.entryPrice || 0);
    const entrySec = __normSec(item.entryCandleTimeSec ?? item.entryTime ?? item.newsCandleTimeSec);

    if (entryPrice <= 0 || entrySec <= 0 || /EXPIRE|SKIP|PANTANG|NO_ENTRY|NONE/.test(statusStr)) {
      return item;
    }

    executedCount++;
    const biasStr = String(item.effectiveBias || item.side || item.rawGoldBias || 'BUY').toUpperCase();
    const isBuy = biasStr.includes('BUY') || biasStr.includes('LONG') || biasStr.includes('BULL');
    const side = isBuy ? 'BUY' : 'SELL';

    const origSl = Number(item.origSlPrice || item.slPrice || (isBuy ? entryPrice - slPipsDefault * pipSize : entryPrice + slPipsDefault * pipSize));
    const tpPrice = Number(item.tpPrice || (isBuy ? entryPrice + tpPipsDefault * pipSize : entryPrice - tpPipsDefault * pipSize));

    const riskDist = Math.max(pipSize, Math.abs(entryPrice - origSl));
    const slPips = Math.round(riskDist / pipSize);
    const tpPips = Math.round(Math.abs(tpPrice - entryPrice) / pipSize);
    const beTriggerPrice = Number((isBuy ? entryPrice + riskDist : entryPrice - riskDist).toFixed(2));

    let outcome = String(item.outcome || '').toUpperCase();
    let exitSec = __normSec(item.exitCandleTimeSec ?? item.exitTime) || entrySec;
    let exitWIB = item.exitWIB || '';
    let exitPrice = Number(item.exitPrice || 0);
    let beTriggered = false;
    let beTime = null;
    let currentSl = origSl;
    let durationBars = 1;

    const startIdx = findCandleIdx(entrySec);
    if (startIdx >= 0) {
      let resolved = false;
      for (let i = startIdx; i < candles.length; i++) {
        const bar = candles[i];
        const bHigh = bar.high;
        const bLow = bar.low;
        const bOpen = bar.open;
        const bClose = bar.close;
        const bTime = bar.time;
        durationBars = (i - startIdx) + 1;

        if (!beTriggered) {
          const hitOrigSl = isBuy ? (bLow <= origSl) : (bHigh >= origSl);
          const hitBeLevel = autoBe && (isBuy ? (bHigh >= beTriggerPrice) : (bLow <= beTriggerPrice));
          const hitTpDirect = isBuy ? (bHigh >= tpPrice) : (bLow <= tpPrice);

          if (hitOrigSl && !hitBeLevel) {
            outcome = 'LOSS';
            exitPrice = origSl;
            exitSec = bTime;
            resolved = true;
            break;
          }

          if (hitOrigSl && hitBeLevel) {
            const movedFavorFirst = isBuy ? (bClose >= bOpen) : (bClose <= bOpen);
            if (!movedFavorFirst) {
              outcome = 'LOSS';
              exitPrice = origSl;
              exitSec = bTime;
              resolved = true;
              break;
            }
          }

          if (hitBeLevel) {
            beTriggered = true;
            beTime = bTime;
            currentSl = entryPrice;

            if (hitTpDirect) {
              outcome = 'WIN';
              exitPrice = tpPrice;
              exitSec = bTime;
              resolved = true;
              break;
            }
            const reversedSameBar = isBuy ? (bClose <= entryPrice) : (bClose >= entryPrice);
            if (reversedSameBar && i > startIdx) {
              outcome = 'BE';
              exitPrice = entryPrice;
              exitSec = bTime;
              resolved = true;
              break;
            }
            continue;
          }

          if (hitTpDirect) {
            outcome = 'WIN';
            exitPrice = tpPrice;
            exitSec = bTime;
            resolved = true;
            break;
          }
        } else {
          const hitBeExit = isBuy ? (bLow <= entryPrice) : (bHigh >= entryPrice);
          const hitTp = isBuy ? (bHigh >= tpPrice) : (bLow <= tpPrice);

          if (hitBeExit && hitTp) {
            const tpFirst = isBuy ? (bClose >= bOpen) : (bClose <= bOpen);
            outcome = tpFirst ? 'WIN' : 'BE';
            exitPrice = tpFirst ? tpPrice : entryPrice;
            exitSec = bTime;
            resolved = true;
            break;
          }
          if (hitBeExit) {
            outcome = 'BE';
            exitPrice = entryPrice;
            exitSec = bTime;
            resolved = true;
            break;
          }
          if (hitTp) {
            outcome = 'WIN';
            exitPrice = tpPrice;
            exitSec = bTime;
            resolved = true;
            break;
          }
        }
      }

      if (!resolved && candles.length > 0) {
        const lastBar = candles[candles.length - 1];
        exitPrice = lastBar.close;
        exitSec = lastBar.time;
        const diff = Math.round(((isBuy ? (exitPrice - entryPrice) : (entryPrice - exitPrice)) / pipSize));
        outcome = diff > 0 ? 'WIN' : (diff === 0 ? 'BE' : 'LOSS');
      }
      exitWIB = __formatWibFromSec(exitSec) || exitWIB;
    }

    let tradePips = 0;
    if (outcome === 'WIN') {
      tradePips = tpPips;
      wins++;
    } else if (outcome === 'BE') {
      tradePips = 0;
      beCount++;
    } else {
      outcome = 'LOSS';
      tradePips = -slPips;
      losses++;
    }
    netPips += tradePips;

    return Object.assign(item, {
      no: executedCount,
      side,
      indicator: item.code || 'MACRO',
      newsTitle: item.event || item.code || 'Rilis Makro USD',
      newsTime: __normSec(item.newsCandleTimeSec) || entrySec,
      entryTime: entrySec,
      exitTime: exitSec,
      exitCandleTimeSec: exitSec,
      exitWIB,
      origSlPrice: origSl,
      slPrice: currentSl,
      tpPrice,
      beTriggerPrice,
      beTriggered,
      beTime,
      exitPrice: exitPrice || (outcome === 'WIN' ? tpPrice : (outcome === 'BE' ? entryPrice : origSl)),
      outcome,
      pipsResult: tradePips,
      pips: tradePips,
      durationBars
    });
  });

  const winRate = executedCount > 0 ? Number(((wins / executedCount) * 100).toFixed(1)) : 0;
  const nonLossRate = executedCount > 0 ? Number((((wins + beCount) / executedCount) * 100).toFixed(1)) : 0;

  const updatedSummary = Object.assign({}, resultObj.summary || {}, {
    executedTrades: executedCount,
    wins,
    beCount,
    losses,
    winRate,
    nonLossRate,
    netPips,
    autoBe
  });

  return Object.assign({}, resultObj, {
    autoBe,
    totalTrades: executedCount,
    wins,
    beCount,
    losses,
    winRate,
    nonLossRate,
    netPips,
    summary: updatedSummary,
    trades: updatedTrades
  });
}
