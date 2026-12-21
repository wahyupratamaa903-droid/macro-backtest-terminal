async function fetchWithTimeout(url, ms = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (MacroBacktestTerminal/2.0)' }
    });
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const rawPair = String(req.query?.pair || req.query?.instrument || req.query?.symbol || 'XAUUSD')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  const isEur = rawPair === 'EURUSD';

  const cfg = isEur
    ? { symbol: 'EURUSD', decimals: 5, pipSize: 0.0001, spreadHalf: 0.0001 }
    : { symbol: 'XAUUSD', decimals: 2, pipSize: 0.1, spreadHalf: 0.15 };

  const sources = isEur
    ? [
        async () => {
          const r = await fetchWithTimeout('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/EUR/USD', 3200);
          if (!r.ok) return null;
          const j = await r.json();
          const tier = j?.[0]?.spreadProfilePrices?.[0];
          const bid = Number(tier?.bid);
          const ask = Number(tier?.ask);
          const mid = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : (bid || ask);
          return Number.isFinite(mid) && mid > 0.5 && mid < 3
            ? { price: mid, bid, ask, source: 'Swissquote Spot EUR/USD' }
            : null;
        },
        async () => {
          const r = await fetchWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/EURUSD=X?interval=1m&range=1d', 3200);
          if (!r.ok) return null;
          const j = await r.json();
          const price = Number(j?.chart?.result?.[0]?.meta?.regularMarketPrice);
          return Number.isFinite(price) && price > 0.5 && price < 3
            ? { price, source: 'Yahoo Spot EURUSD=X' }
            : null;
        }
      ]
    : [
        async () => {
          const r = await fetchWithTimeout('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD', 3200);
          if (!r.ok) return null;
          const j = await r.json();
          const tier = j?.[0]?.spreadProfilePrices?.[0];
          const bid = Number(tier?.bid);
          const ask = Number(tier?.ask);
          const mid = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : (bid || ask);
          return Number.isFinite(mid) && mid > 500
            ? { price: mid, bid, ask, source: 'Swissquote Spot XAU/USD' }
            : null;
        },
        async () => {
          const r = await fetchWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/XAUUSD=X?interval=1m&range=1d', 3200);
          if (!r.ok) return null;
          const j = await r.json();
          const price = Number(j?.chart?.result?.[0]?.meta?.regularMarketPrice);
          return Number.isFinite(price) && price > 500
            ? { price, source: 'Yahoo Spot XAUUSD=X' }
            : null;
        },
        async () => {
          const r = await fetchWithTimeout('https://data-asg.goldprice.org/dbXRates/USD', 3200);
          if (!r.ok) return null;
          const j = await r.json();
          const price = Number(j?.items?.[0]?.xauPrice);
          return Number.isFinite(price) && price > 500
            ? { price, source: 'GoldPrice Spot XAU/USD' }
            : null;
        }
      ];

  for (const fn of sources) {
    try {
      const out = await fn();
      if (out) {
        const mid = Number(out.price.toFixed(cfg.decimals));
        const bid = Number.isFinite(out.bid) && out.bid > 0 ? Number(out.bid.toFixed(cfg.decimals)) : Number((mid - cfg.spreadHalf).toFixed(cfg.decimals));
        const ask = Number.isFinite(out.ask) && out.ask > 0 ? Number(out.ask.toFixed(cfg.decimals)) : Number((mid + cfg.spreadHalf).toFixed(cfg.decimals));
        return res.status(200).json({
          ok: true,
          symbol: cfg.symbol,
          price: mid,
          bid,
          ask,
          spreadPips: Number(((ask - bid) / cfg.pipSize).toFixed(1)),
          source: out.source,
          timestamp: Date.now()
        });
      }
    } catch (_) {}
  }

  return res.status(502).json({ ok: false, error: `Feed harga live ${cfg.symbol} sementara tidak tersedia` });
}
