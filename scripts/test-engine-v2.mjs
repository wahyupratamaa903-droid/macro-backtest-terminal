import assert from 'node:assert/strict';
import {
  parseMacroNumber,
  evaluateEventBias,
  dedupeMacroEvents,
  aggregateBars,
  formatWibFromUtcSec,
  runBacktestV2
} from '../api/_lib/backtest-engine-v2.js';

const H4 = 14400;
const T0 = Math.floor(Date.UTC(2024, 5, 10, 12, 0, 0) / 1000);
const bar = (idx, o, h, l, c) => ({ time: T0 + idx * H4, open: o, high: h, low: l, close: c });
const ev = (code, dayOffset, prev, act, fcst = null) => ({
  dateISO: new Date((T0 + dayOffset * H4 + 7 * 3600) * 1000).toISOString().slice(0, 10),
  timeWIB: '19:30',
  code,
  event: `${code} Test`,
  previous: prev,
  forecast: fcst,
  actual: act
});

// 1. Parser < > and K/M scaling
assert.equal(parseMacroNumber('<0.25%').scaled, 0.25);
assert.equal(evaluateEventBias({ previous: '900K', actual: '1.2M' }).rawBias, 'SELL');
assert.equal(evaluateEventBias({ previous: '1.2M', actual: '900K' }).rawBias, 'BUY');
assert.equal(evaluateEventBias({ previous: '3.0%', forecast: '-', actual: '3.2%' }, 'FORECAST').usedBaseLabel, 'Previous');

// 2. Timestamp WIB format (no double +14h)
assert.equal(formatWibFromUtcSec(Math.floor(Date.UTC(2024, 5, 13, 20, 0, 0) / 1000)), '2024-06-14 03:00 WIB');

// 3. SELL + bearish news bar -> wait bullish pullback -> wait bearish confirm -> entry on bearish close
{
  const candles = [
    bar(0, 2000, 2005, 1988, 1990), // news bearish
    bar(1, 1990, 1992, 1984, 1986), // still bearish
    bar(2, 1986, 1996, 1985, 1994), // bullish pullback
    bar(3, 1994, 2100, 1900, 1989), // bearish confirm with HUGE wicks (must NOT trigger SL/TP!)
    bar(4, 1989, 1991, 1980, 1982)  // open trade evaluation starts here
  ];
  const res = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, autoBe: false });
  const t = res.trades[0];
  assert.equal(t.effectiveBias, 'SELL');
  assert.equal(t.entryPrice, 1989);
  assert.equal(t.outcome, 'OPEN');
  assert.equal(res.summary.closedTrades, 0);
  assert.equal(res.summary.openTrades, 1);
  assert.equal(t.floatingPips, 70);
}

// 4. SELL + bullish news bar -> wait bearish confirm directly
{
  const candles = [
    bar(0, 2005, 2008, 1998, 2000), // news candle (dilewati)
    bar(1, 2000, 2012, 1998, 2010), // bullish pullback (after news)
    bar(2, 2010, 2015, 2004, 2006), // bearish confirm -> SELL @ 2006
    bar(3, 2006, 2008, 1960, 1965)  // hits TP 400 pips (1966)
  ];
  const res = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, autoBe: false });
  assert.equal(res.trades[0].entryPrice, 2006);
  assert.equal(res.trades[0].outcome, 'WIN');
  assert.equal(res.trades[0].pipsResult, 400);
}

// 5. BUY + bullish news bar -> wait bearish pullback -> wait bullish confirm
{
  const candles = [
    bar(0, 2000, 2012, 1998, 2010), // news bullish
    bar(1, 2010, 2011, 2000, 2002), // bearish pullback
    bar(2, 2002, 2009, 2001, 2008), // bullish confirm -> BUY @ 2008
    bar(3, 2008, 2030, 2007, 2029), // +1R (2028) -> triggers BE
    bar(4, 2029, 2030, 2006, 2010)  // retraces to 2008 -> BE (0 pips)
  ];
  const res = runBacktestV2([ev('CPI', 0, '3.5%', '3.0%')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, autoBe: true });
  assert.equal(res.trades[0].outcome, 'BE');
  assert.equal(res.trades[0].pipsResult, 0);
  assert.equal(res.trades[0].beTriggered, true);
}

// 6. BUY + bearish news bar -> wait bullish confirm directly + EURUSD 5-decimal precision
{
  const candles = [
    bar(0, 1.08120, 1.08150, 1.08080, 1.08100), // news candle (dilewati)
    bar(1, 1.08100, 1.08120, 1.07950, 1.07980), // bearish pullback (after news)
    bar(2, 1.07980, 1.08020, 1.07970, 1.08000), // bullish confirm -> BUY @ 1.08000
    bar(3, 1.08000, 1.08520, 1.07990, 1.08510)  // hits TP 50 pips (1.08500)
  ];
  const res = runBacktestV2([ev('CPI', 0, '3.5%', '3.0%')], candles, { instrument: 'EURUSD', slPips: 25, tpPips: 50, autoBe: false });
  assert.equal(res.trades[0].entryPrice, 1.08);
  assert.equal(res.trades[0].tpPrice, 1.085);
  assert.equal(res.trades[0].slPrice, 1.0775);
  assert.equal(res.trades[0].outcome, 'WIN');
  assert.equal(res.trades[0].pipsResult, 50);
}

// 7. Same-bar SL & TP in CONSERVATIVE mode -> LOSS
{
  const candles = [
    bar(0, 2002, 2004, 1999, 2000), // news candle (dilewati)
    bar(1, 2000, 2005, 1990, 1992), // bearish pullback (after news)
    bar(2, 1992, 1998, 1991, 1997), // BUY @ 1997
    bar(3, 1997, 2050, 1970, 2040)  // hits both SL (1977) and TP (2037)
  ];
  const res = runBacktestV2([ev('NFP', 0, '200K', '100K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, intrabarMode: 'CONSERVATIVE' });
  assert.equal(res.trades[0].outcome, 'LOSS');
}

// 8. H2 aggregation from H1
{
  const h1a = { time: Math.floor(Date.UTC(2024, 5, 10, 12, 0, 0) / 1000), open: 100, high: 105, low: 98, close: 102 };
  const h1b = { time: Math.floor(Date.UTC(2024, 5, 10, 13, 0, 0) / 1000), open: 102, high: 110, low: 101, close: 108 };
  const h2 = aggregateBars([h1a, h1b], 7200);
  assert.equal(h2.length, 1);
  assert.deepEqual([h2[0].open, h2[0].high, h2[0].low, h2[0].close], [100, 110, 98, 108]);
}

// 9. Dedup preserves two FOMC meetings >48h apart in the same month (e.g. March 2020)
{
  const e1 = { dateISO: '2020-03-03', timeWIB: '22:00', code: 'BUNGA', event: 'Fed Rate', previous: '1.75%', actual: '1.25%' };
  const e2 = { dateISO: '2020-03-16', timeWIB: '04:00', code: 'BUNGA', event: 'Fed Rate', previous: '1.25%', actual: '0.25%' };
  assert.equal(dedupeMacroEvents([e1, e2]).length, 2);
}

// 10. SINGLE_ACTIVE & maxTradesPerMonth
{
  const candles = Array.from({ length: 12 }, (_, i) =>
    i === 0 ? bar(i, 2000, 2002, 1990, 1992) :
    i === 1 ? bar(i, 1992, 1999, 1991, 1998) :
    i === 2 ? bar(i, 1998, 2005, 1997, 2004) :
    i === 3 ? bar(i, 2004, 2005, 1995, 1996) :
    i === 4 ? bar(i, 1996, 2005, 1995, 2004) :
    bar(i, 2004, 2006, 2002, 2005)
  );
  const res = runBacktestV2(
    [ev('NFP', 0, '200K', '100K'), { dateISO: '2024-06-11', timeWIB: '03:30', code: 'CPI', event: 'CPI Test', previous: '3.5%', actual: '3.0%' }],
    candles,
    { instrument: 'XAUUSD', slPips: 500, tpPips: 1000, positionPolicy: 'SINGLE_ACTIVE', cancelOnNextNews: false }
  );
  assert.equal(res.summary.executedTrades, 1);
  assert.equal(res.trades[1].tradeStatus, 'SKIPPED_ACTIVE_POSITION');
}

// 11. DOJI always neutral and counts toward maxWaitBars (ignoreDoji removed)
{
  const candles = [
    bar(0, 2000, 2002, 1988, 1990), // news bearish
    bar(1, 1990, 1992, 1988, 1990), // DOJI (counts as bar 1)
    bar(2, 1990, 1996, 1989, 1995), // bullish pullback (bar 2)
    bar(3, 1995, 1996, 1985, 1987), // bearish confirm (bar 3) -> SELL @ 1987
    bar(4, 1987, 1989, 1980, 1982)
  ];
  const rExpire = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, maxWaitBars: 2 });
  assert.equal(rExpire.summary.executedTrades, 0);
  assert.equal(rExpire.trades[0].tradeStatus, 'EXPIRED_MAX_WAIT');

  const rEnter = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, maxWaitBars: 3 });
  assert.equal(rEnter.summary.executedTrades, 1);
  assert.equal(rEnter.trades[0].entryPrice, 1987);
}

// 12. DOJI never falsely acts as pullback
{
  const candles = [
    bar(0, 2000, 2002, 1988, 1990), // news bearish
    bar(1, 1990, 1992, 1988, 1990), // DOJI
    bar(2, 1990, 1991, 1984, 1986)  // bearish
  ];
  const r = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400 });
  assert.equal(r.summary.executedTrades, 0);
  assert.equal(r.trades[0].tradeStatus, 'PENDING_CONFIRM');
}

// 13. M1_DRILLDOWN resolves ambiguous SL/TP bar accurately & flags fallback/ties
{
  const candles = [
    bar(0, 2002, 2005, 1999, 2000), // news candle (dilewati)
    bar(1, 2000, 2001, 1994, 1995), // bearish pullback for BUY
    bar(2, 1995, 2001, 1994, 2000), // bullish confirm -> BUY @ 2000 (SL 1980, TP 2040)
    bar(3, 2000, 2045, 1975, 2030)  // ambiguous H4 bar: hits both SL & TP
  ];
  const baseCfg = { instrument: 'XAUUSD', slPips: 200, tpPips: 400, autoBe: false, intrabarMode: 'M1_DRILLDOWN' };
  const evBuy = [ev('NFP', 0, '200K', '100K')];
  const t2 = candles[3].time;

  const rNoM1 = runBacktestV2(evBuy, candles, baseCfg);
  assert.deepEqual(rNoM1.ambiguousBarTimes, [t2]);
  assert.equal(rNoM1.trades[0].outcome, 'LOSS');
  assert.equal(rNoM1.intrabarMeta.fallbackBars, 1);

  const slFirst = new Map([[t2, [
    { time: t2, closeTime: t2 + 60, open: 2000, high: 2005, low: 1975, close: 1978 },
    { time: t2 + 60, closeTime: t2 + 120, open: 1978, high: 2045, low: 1978, close: 2030 }
  ]]]);
  const rSl = runBacktestV2(evBuy, candles, { ...baseCfg, intrabarM1Map: slFirst });
  assert.equal(rSl.trades[0].outcome, 'LOSS');
  assert.equal(rSl.intrabarMeta.m1ResolvedBars, 1);
  assert.equal(rSl.intrabarMeta.fallbackBars, 0);

  const tpFirst = new Map([[t2, [
    { time: t2, closeTime: t2 + 60, open: 2000, high: 2045, low: 1998, close: 2042 },
    { time: t2 + 60, closeTime: t2 + 120, open: 2042, high: 2042, low: 1975, close: 2030 }
  ]]]);
  const rTp = runBacktestV2(evBuy, candles, { ...baseCfg, intrabarM1Map: tpFirst });
  assert.equal(rTp.trades[0].outcome, 'WIN');
  assert.equal(rTp.intrabarMeta.m1ResolvedBars, 1);
  assert.equal(rTp.intrabarMeta.m1TieBars, 0);

  const tie1m = new Map([[t2, [
    { time: t2, closeTime: t2 + 60, open: 2000, high: 2045, low: 1975, close: 2030 }
  ]]]);
  const rTie = runBacktestV2(evBuy, candles, { ...baseCfg, intrabarM1Map: tie1m });
  assert.equal(rTie.trades[0].outcome, 'LOSS');
  assert.equal(rTie.intrabarMeta.m1TieBars, 1);
}

// 14. Majority Filter Bulanan: 2B-2S tie follows latest news (no forced BUY)
{
  const candles = [];
  for (let i = 0; i <= 50; i++) candles.push(bar(i, 2000, 2001, 1999, 2000));
  const evs = [
    ev('NFP', 0, '200K', '100K'),
    ev('CPI', 1, '2.0%', '1.0%'),
    ev('FOMC', 2, '4.50%', '5.00%'),
    ev('NFP', 15, '200K', '300K')
  ];
  const r = runBacktestV2(evs, candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400, monthlyMajorityFilter: true });
  const last = r.trades[r.trades.length - 1];
  assert.equal(last.monthScore, '2B-2S');
  assert.equal(last.effectiveBias, 'SELL');
  assert.equal(last.ruleApplied, 'SINGLE_NEWS_SIGNAL');
}

// 15. Consecutive same-direction candles keep waiting in WAIT_PULLBACK
{
  const candles = [
    bar(0, 2000, 2002, 1988, 1990), // bearish news candle
    bar(1, 1990, 1991, 1983, 1985), // bearish #2 (still WAIT_PULLBACK)
    bar(2, 1985, 1993, 1984, 1992), // bullish pullback
    bar(3, 1992, 1993, 1981, 1982)  // bearish confirm -> SELL @ 1982
  ];
  const r = runBacktestV2([ev('NFP', 0, '100K', '200K')], candles, { instrument: 'XAUUSD', slPips: 200, tpPips: 400 });
  assert.equal(r.summary.executedTrades, 1);
  assert.equal(r.trades[0].entryPrice, 1982);
}

// 16. News candle itself is skipped (even if opposite color) — mirrors NFP 2024-01-05
{
  const candles = [
    bar(0, 2040, 2060, 2033, 2055), // news candle H4 (Hijau) -> dilewati
    bar(1, 2055, 2056, 2044, 2045), // #1 setelah news (Merah) -> WAIT_PULLBACK
    bar(2, 2045, 2047, 2043, 2045), // Doji -> tetap WAIT_PULLBACK
    bar(3, 2045, 2046, 2035, 2036), // Merah -> tetap WAIT_PULLBACK
    bar(4, 2036, 2037, 2019, 2020), // Merah -> tetap WAIT_PULLBACK
    bar(5, 2020, 2036, 2019, 2034), // Hijau -> WAIT_CONFIRM
    bar(6, 2034, 2035, 2028, 2030)  // Merah -> ENTRY SELL @ 2030
  ];
  const r = runBacktestV2([ev('NFP', 0, '173K', '216K')], candles, { instrument: 'XAUUSD', slPips: 250, tpPips: 250, autoBe: false });
  assert.equal(r.summary.executedTrades, 1);
  assert.equal(r.trades[0].effectiveBias, 'SELL');
  assert.equal(r.trades[0].newsCandleTimeSec, candles[0].time);
  assert.equal(r.trades[0].entryCandleTimeSec, candles[6].time);
  assert.equal(r.trades[0].entryPrice, 2030);

  // Cabang sebaliknya: candle #1 setelah news langsung Hijau -> tunggu 1 Merah -> SELL
  const c2 = [
    bar(0, 2055, 2056, 2044, 2045), // news candle H4 (Merah) -> dilewati
    bar(1, 2045, 2054, 2044, 2052), // #1 setelah news (Hijau) -> WAIT_CONFIRM
    bar(2, 2052, 2053, 2040, 2042)  // Merah -> ENTRY SELL @ 2042
  ];
  const r2 = runBacktestV2([ev('NFP', 0, '173K', '216K')], c2, { instrument: 'XAUUSD', slPips: 250, tpPips: 250, autoBe: false });
  assert.equal(r2.summary.executedTrades, 1);
  assert.equal(r2.trades[0].entryCandleTimeSec, c2[2].time);
  assert.equal(r2.trades[0].entryPrice, 2042);
}

console.log('ALL 16 ENGINE V2 ASSERTION GROUPS PASSED!');
