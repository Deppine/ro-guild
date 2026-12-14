// Guild website API — Vercel serverless function + Upstash Redis
import { Redis } from '@upstash/redis';

const redis = new Redis({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

const CLASSES = ['Knight','Crusader','Wizard','Sage','Hunter','Bard','Dancer','Priest','Monk',
                 'Assassin','Rogue','Blacksmith','Alchemist','Rebel','Kanos'];
const POSITIONS = ['L','C','V','S','E','M'];
const LANES = ['T','M','B'];
const K = { ov: 'guild:ov', league: 'guild:league', gn: 'guild:gn', ver: 'guild:ver', elite: 'guild:elite', imp: 'guild:imp' };

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const cleanName = s => typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
const ID_RE = /^[ma][a-z0-9]{1,24}$/;

function cleanMember(data) {
  const c = {};
  if (data.deleted) { c.deleted = true; return c; }
  if (data.added) c.added = true;
  const n = cleanName(data.name); if (n) c.name = n;
  if (CLASSES.includes(data.cls)) c.cls = data.cls;
  if (POSITIONS.includes(data.pos)) c.pos = data.pos;
  const rk = cleanName(data.rk).slice(0, 24); if (rk) c.rk = rk;
  const lv = Number(data.lv); if (Number.isInteger(lv) && lv > 0 && lv < 1000) c.lv = lv;
  const gs = Number(data.gs); if (Number.isFinite(gs) && gs > 0 && gs < 1e8) c.gs = Math.round(gs);
  const lo = Number(data.lo); if (Number.isFinite(lo) && lo > 1.5e12 && lo < 4e12) c.lo = Math.round(lo); // last seen online (ms)
  if (c.lo && data.ge) c.ge = true; // "offline more than N days": lo is an upper bound
  for (const k of ['act', 'con']) { const v = Number(data[k]); if (Number.isInteger(v) && v >= 0 && v < 1e7) c[k] = v; }
  return c;
}
function cleanLeague(parties) {
  if (!Array.isArray(parties)) throw fail('bad league');
  return parties.slice(0, 60).filter(p => p && typeof p.id === 'string' && LANES.includes(p.lane)).map(p => ({
    id: String(p.id).slice(0, 12),
    lane: p.lane,
    members: (Array.isArray(p.members) ? p.members : []).filter(x => typeof x === 'string').slice(0, 5).map(x => x.slice(0, 26)),
    leader: typeof p.leader === 'string' ? p.leader.slice(0, 26) : null,
  }));
}

async function checkPinRaw(pin, ip) {
  const real = process.env.EDIT_PIN;
  if (!real) return true; // no EDIT_PIN set: everyone with the link can edit
  const key = 'guild:fail:' + ip;
  const tries = Number(await redis.get(key)) || 0;
  if (tries >= 10) throw fail('too many attempts, wait 10 minutes', 429);
  if (String(pin || '') === String(real)) return true;
  await redis.incr(key);
  await redis.expire(key, 600);
  return false;
}
async function auth(pin, ip) {
  if (!(await checkPinRaw(pin, ip))) throw fail('PIN', 403);
}

const H = {
  async getState(since) {
    const ver = Number(await redis.get(K.ver)) || 0;
    if (since !== undefined && since !== null && Number(since) === ver) return { ver, same: true };
    const [ov, league, gn, elite, imp] = await Promise.all([redis.hgetall(K.ov), redis.get(K.league), redis.get(K.gn), redis.get(K.elite), redis.get(K.imp)]);
    return { ov: ov || {}, league: league || null, elite: elite || null, imp: Number(imp) || 0, gn: gn ? String(gn) : '', ver };
  },
  async checkPin(pin, ip) { return checkPinRaw(pin, ip); },
  async setMember(pin, id, data, ip) {
    await auth(pin, ip);
    if (typeof id !== 'string' || !ID_RE.test(id)) throw fail('bad id');
    if (data && typeof data === 'object') {
      const c = cleanMember(data);
      if ((await redis.hlen(K.ov)) >= 400 && !(await redis.hexists(K.ov, id))) throw fail('too many members');
      await redis.hset(K.ov, { [id]: c });
    } else {
      await redis.hdel(K.ov, id);
    }
    return redis.incr(K.ver);
  },
  async setLeague(pin, parties, ip) {
    await auth(pin, ip);
    await redis.set(K.league, cleanLeague(parties));
    return redis.incr(K.ver);
  },
  // Replace the whole roster at once (Excel/CSV import)
  async importRoster(pin, ov, league, ip) {
    await auth(pin, ip);
    if (!ov || typeof ov !== 'object' || Array.isArray(ov)) throw fail('bad roster');
    const entries = Object.entries(ov);
    if (entries.length > 400) throw fail('too many members');
    const out = {};
    for (const [id, d] of entries) if (ID_RE.test(id) && d && typeof d === 'object') out[id] = cleanMember(d);
    const tx = redis.multi();
    tx.del(K.ov);
    if (Object.keys(out).length) tx.hset(K.ov, out);
    tx.set(K.league, cleanLeague(league));
    tx.set(K.imp, Date.now());
    tx.incr(K.ver);
    const r = await tx.exec();
    return r[r.length - 1];
  },
  // Elite event lineup: 10 parties x 5 = 50 members max
  async setElite(pin, parties, ip) {
    await auth(pin, ip);
    if (!Array.isArray(parties)) throw fail('bad elite');
    const seen = new Set();
    const out = parties.slice(0, 10).map((p, i) => {
      const mem = (p && Array.isArray(p.members) ? p.members : [])
        .filter(x => typeof x === 'string' && ID_RE.test(x) && !seen.has(x)).slice(0, 5);
      mem.forEach(x => seen.add(x));
      return { id: 'e' + (i + 1), members: mem };
    });
    await redis.set(K.elite, out);
    return redis.incr(K.ver);
  },
  async setGuild(pin, name, ip) {
    await auth(pin, ip);
    const n = cleanName(name);
    if (!n) throw fail('bad name');
    await redis.set(K.gn, n);
    return redis.incr(K.ver);
  },
};
const ARITY = { getState: 1, checkPin: 1, setMember: 3, setLeague: 2, setGuild: 2, importRoster: 3, setElite: 2 };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { fn, args } = body;
  if (!Object.hasOwn(ARITY, fn)) return res.status(400).json({ error: 'unknown action' });
  const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
  const a = (Array.isArray(args) ? args : []).slice(0, ARITY[fn]);
  while (a.length < ARITY[fn]) a.push(undefined);
  try {
    const result = await H[fn](...a, ip);
    return res.status(200).json({ result });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'server error' });
  }
}
