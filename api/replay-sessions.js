// Multi-Database Cloud Persistence: Supabase PostgreSQL / Upstash Redis / Neon PostgreSQL
const memoryFallback = globalThis.__XAU_MEM_SESSIONS__ || (globalThis.__XAU_MEM_SESSIONS__ = new Map());

async function supabaseRequest(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
      ...(options.headers || {})
    }
  });
  if (!res.ok) throw new Error(`Supabase HTTP ${res.status}`);
  return res.json();
}

async function upstashCommand(args) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  const data = await res.json();
  return data.result;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const hasSupabase = Boolean(process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY));
  const hasUpstash = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
  const id = req.query && req.query.id ? String(req.query.id) : null;

  try {
    // 1. SUPABASE POSTGRESQL
    if (hasSupabase) {
      if (req.method === 'GET') {
        if (id) {
          const rows = await supabaseRequest(`replay_sessions?id=eq.${encodeURIComponent(id)}&select=payload`);
          const session = rows && rows[0] ? rows[0].payload : null;
          return res.status(200).json({ ok: Boolean(session), session, storage: 'supabase' });
        }
        const rows = await supabaseRequest('replay_sessions?select=payload&order=updated_at.desc');
        const sessions = (rows || []).map((r) => r.payload).filter(Boolean);
        return res.status(200).json({ ok: true, sessions, storage: 'supabase' });
      }
      if (req.method === 'POST') {
        const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        const session = body.session;
        if (!session || !session.id) return res.status(400).json({ ok: false, error: 'Invalid session' });
        await supabaseRequest('replay_sessions', {
          method: 'POST',
          body: JSON.stringify([{
            id: session.id,
            updated_at: session.updatedAt || new Date().toISOString(),
            payload: session
          }])
        });
        return res.status(200).json({ ok: true, storage: 'supabase' });
      }
      if (req.method === 'DELETE' && id) {
        await supabaseRequest(`replay_sessions?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
        return res.status(200).json({ ok: true, storage: 'supabase' });
      }
    }

    // 2. UPSTASH REDIS
    if (hasUpstash) {
      if (req.method === 'GET') {
        if (id) {
          const raw = await upstashCommand(['HGET', 'xau_replay_sessions', id]);
          const session = raw ? JSON.parse(raw) : null;
          return res.status(200).json({ ok: Boolean(session), session, storage: 'upstash-redis' });
        }
        const all = await upstashCommand(['HVALS', 'xau_replay_sessions']);
        const sessions = (all || []).map((item) => {
          try { return JSON.parse(item); } catch (_) { return null; }
        }).filter(Boolean);
        return res.status(200).json({ ok: true, sessions, storage: 'upstash-redis' });
      }
      if (req.method === 'POST') {
        const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
        const session = body.session;
        if (!session || !session.id) return res.status(400).json({ ok: false, error: 'Invalid session' });
        await upstashCommand(['HSET', 'xau_replay_sessions', session.id, JSON.stringify(session)]);
        return res.status(200).json({ ok: true, storage: 'upstash-redis' });
      }
      if (req.method === 'DELETE' && id) {
        await upstashCommand(['HDEL', 'xau_replay_sessions', id]);
        return res.status(200).json({ ok: true, storage: 'upstash-redis' });
      }
    }

    // 3. FALLBACK MEMORY (JIKA ENV DB BELUM DISET DI VERCEL)
    if (req.method === 'GET') {
      if (id) {
        const session = memoryFallback.get(id) || null;
        return res.status(200).json({ ok: Boolean(session), session, storage: 'memory-fallback' });
      }
      return res.status(200).json({ ok: true, sessions: Array.from(memoryFallback.values()), storage: 'memory-fallback' });
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const session = body.session;
      if (!session || !session.id) return res.status(400).json({ ok: false, error: 'Invalid session' });
      memoryFallback.set(session.id, session);
      return res.status(200).json({ ok: true, storage: 'memory-fallback' });
    }
    if (req.method === 'DELETE' && id) {
      memoryFallback.delete(id);
      return res.status(200).json({ ok: true, storage: 'memory-fallback' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
};
