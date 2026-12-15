export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const sources = [
    async () => {
      const r = await fetch('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD', {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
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
      const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/XAUUSD=X?interval=1m&range=1d', {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (!r.ok) return null;
      const j = await r.json();
      const price = Number(j?.chart?.result?.[0]?.meta?.regularMarketPrice);
      return Number.isFinite(price) && price > 500
        ? { price, source: 'Yahoo Spot XAUUSD=X' }
        : null;
    },
    async () => {
      const r = await fetch('https://data-asg.goldprice.org/dbXRates/USD', {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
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
        return res.status(200).json({
          ok: true,
          symbol: 'XAUUSD',
          price: Number(out.price.toFixed(2)),
          bid: out.bid ? Number(out.bid.toFixed(2)) : null,
          ask: out.ask ? Number(out.ask.toFixed(2)) : null,
          source: out.source,
          timestamp: Date.now()
        });
      }
    } catch (_) {}
  }

  return res.status(502).json({ ok: false, error: 'Feed harga live sementara tidak tersedia' });
}
