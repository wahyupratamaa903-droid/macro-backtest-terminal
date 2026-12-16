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
export function applyAutoBreakEvenToSimulation(resultObj, candlesInput, options = {}) {
  if (!resultObj || typeof resultObj !== 'object') return resultObj;
  const autoBe = options.autoBe !== false && String(options.autoBe) !== '0' && String(options.autoBe) !== 'false';
  const slPips = Math.max(1, Number(options.slPips || resultObj.slPips || 200));
  const tpPips = Math.max(1, Number(options.tpPips || resultObj.tpPips || 400));
  const pipSize = 0.1; // XAUUSD: 1 pip = $0.10

  const candles = Array.isArray(candlesInput) && candlesInput.length > 0
    ? candlesInput
    : (Array.isArray(resultObj.chartCandles) ? resultObj.chartCandles : []);

  const rawTrades = Array.isArray(resultObj.trades)
    ? resultObj.trades
    : (Array.isArray(resultObj.results) ? resultObj.results : []);

  if (rawTrades.length === 0) return resultObj;

  // Bangun index waktu candle H4 untuk pencarian cepat
  const candleTimes = candles.map((c) => Number(c.time));
  const findStartIdx = (entryTimeSec) => {
    let lo = 0, hi = candleTimes.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candleTimes[mid] >= entryTimeSec) {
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

  const enhancedTrades = rawTrades.map((tr, idx) => {
    const item = Object.assign({}, tr);
    const sideRaw = String(item.side || item.direction || item.signal || item.action || 'BUY').toUpperCase();
    const isBuy = sideRaw.includes('BUY') || sideRaw.includes('LONG');
    const side = isBuy ? 'BUY' : 'SELL';

    const entryPrice = Number(item.entryPrice ?? item.entry ?? item.openPrice ?? 0);
    const entrySec = Number(item.entryTime ?? item.entryTimestamp ?? item.time ?? 0);

    const riskDist = Number((slPips * pipSize).toFixed(2));
    const rewardDist = Number((tpPips * pipSize).toFixed(2));

    const origSl = Number((isBuy ? entryPrice - riskDist : entryPrice + riskDist).toFixed(2));
    const tpPrice = Number((isBuy ? entryPrice + rewardDist : entryPrice - rewardDist).toFixed(2));
    // Target 1:1 = jarak sama dengan SL awal dari titik entry
    const beTriggerPrice = Number((isBuy ? entryPrice + riskDist : entryPrice - riskDist).toFixed(2));

    let outcome = String(item.outcome || item.result || item.status || '').toUpperCase();
    let exitPrice = Number(item.exitPrice ?? item.closePrice ?? 0);
    let exitTime = Number(item.exitTime ?? item.closeTime ?? entrySec);
    let beTriggered = false;
    let beTime = null;
    let currentSl = origSl;
    let durationBars = Number(item.durationBars || 1);

    const startIdx = (entryPrice > 0 && entrySec > 0) ? findStartIdx(entrySec) : -1;

    if (startIdx >= 0) {
      let resolved = false;
      for (let i = startIdx; i < candles.length; i++) {
        const bar = candles[i];
        const bHigh = Number(bar.high);
        const bLow = Number(bar.low);
        const bOpen = Number(bar.open);
        const bClose = Number(bar.close);
        const bTime = Number(bar.time);
        durationBars = (i - startIdx) + 1;

        if (!beTriggered) {
          const hitOrigSl = isBuy ? (bLow <= origSl) : (bHigh >= origSl);
          const hitBeLevel = autoBe && (isBuy ? (bHigh >= beTriggerPrice) : (bLow <= beTriggerPrice));
          const hitTpDirect = isBuy ? (bHigh >= tpPrice) : (bLow <= tpPrice);

          if (hitOrigSl && !hitBeLevel) {
            outcome = 'LOSS';
            exitPrice = origSl;
            exitTime = bTime;
            resolved = true;
            break;
          }

          if (hitOrigSl && hitBeLevel) {
            // Dalam 1 candle H4 ekstrem: cek urutan gerak berdasarkan arah body candle
            const movedFavorFirst = isBuy ? (bClose >= bOpen) : (bClose <= bOpen);
            if (!movedFavorFirst) {
              outcome = 'LOSS';
              exitPrice = origSl;
              exitTime = bTime;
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
              exitTime = bTime;
              resolved = true;
              break;
            }
            // Jika pada candle yang sama setelah mencapai 1:1 candle berbalik menutup melewati Entry
            const reversedSameBar = isBuy ? (bClose <= entryPrice) : (bClose >= entryPrice);
            if (reversedSameBar && i > startIdx) {
              outcome = 'BE';
              exitPrice = entryPrice;
              exitTime = bTime;
              resolved = true;
              break;
            }
            continue;
          }

          if (hitTpDirect) {
            outcome = 'WIN';
            exitPrice = tpPrice;
            exitTime = bTime;
            resolved = true;
            break;
          }
        } else {
          // SL sudah berada di titik Entry (BE 1:1 aktif)
          const hitBeExit = isBuy ? (bLow <= entryPrice) : (bHigh >= entryPrice);
          const hitTp = isBuy ? (bHigh >= tpPrice) : (bLow <= tpPrice);

          if (hitBeExit && hitTp) {
            const tpFirst = isBuy ? (bClose >= bOpen) : (bClose <= bOpen);
            if (tpFirst) {
              outcome = 'WIN';
              exitPrice = tpPrice;
            } else {
              outcome = 'BE';
              exitPrice = entryPrice;
            }
            exitTime = bTime;
            resolved = true;
            break;
          }
          if (hitBeExit) {
            outcome = 'BE';
            exitPrice = entryPrice;
            exitTime = bTime;
            resolved = true;
            break;
          }
          if (hitTp) {
            outcome = 'WIN';
            exitPrice = tpPrice;
            exitTime = bTime;
            resolved = true;
            break;
          }
        }
      }

      if (!resolved && candles.length > 0) {
        const lastBar = candles[candles.length - 1];
        exitPrice = Number(lastBar.close);
        exitTime = Number(lastBar.time);
        const diffPips = Math.round(((isBuy ? (exitPrice - entryPrice) : (entryPrice - exitPrice)) / pipSize));
        outcome = diffPips > 0 ? 'WIN' : (diffPips === 0 ? 'BE' : 'LOSS');
      }
    }

    let tradePips = 0;
    if (outcome === 'WIN' || outcome === 'TP') {
      outcome = 'WIN';
      tradePips = tpPips;
      wins++;
    } else if (outcome === 'BE' || outcome === 'BREAK_EVEN') {
      outcome = 'BE';
      tradePips = 0;
      beCount++;
    } else {
      outcome = 'LOSS';
      tradePips = -slPips;
      losses++;
    }
    netPips += tradePips;

    return Object.assign(item, {
      no: idx + 1,
      side,
      entryPrice,
      entryTime: entrySec,
      origSlPrice: origSl,
      slPrice: currentSl,
      tpPrice,
      beTriggerPrice,
      beTriggered,
      beTime,
      exitPrice,
      exitTime,
      outcome,
      pips: tradePips,
      durationBars
    });
  });

  const totalTrades = enhancedTrades.length;
  const winRate = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const nonLossRate = totalTrades > 0 ? Number((((wins + beCount) / totalTrades) * 100).toFixed(1)) : 0;

  const out = Object.assign({}, resultObj, {
    autoBe,
    slPips,
    tpPips,
    wins,
    beCount,
    losses,
    totalTrades,
    winRate,
    nonLossRate,
    netPips
  });

  if (Array.isArray(out.trades)) out.trades = enhancedTrades;
  if (Array.isArray(out.results)) out.results = enhancedTrades;
  if (!Array.isArray(out.trades)) out.trades = enhancedTrades;
  return out;
}
