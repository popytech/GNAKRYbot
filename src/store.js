import postgres from "postgres";

// Stockage durable (Postgres/Supabase, schéma "modbot") si DATABASE_URL est défini, sinon mémoire locale.
const url = process.env.DATABASE_URL;
const sql = url ? postgres(url, { max: 1, idle_timeout: 5, prepare: false }) : null;

const mem = { warns: new Map(), joined: new Map(), flood: new Map() };
const k = (c, u) => `${c}:${u}`;

export async function addWarn(chat, user) {
  if (!sql) { const n = (mem.warns.get(k(chat, user)) || 0) + 1; mem.warns.set(k(chat, user), n); return n; }
  const r = await sql`insert into modbot.warns (chat_id, user_id, count) values (${chat}, ${user}, 1)
    on conflict (chat_id, user_id) do update set count = modbot.warns.count + 1, updated_at = now() returning count`;
  return r[0].count;
}
export async function resetWarns(chat, user) {
  if (!sql) return void mem.warns.delete(k(chat, user));
  await sql`delete from modbot.warns where chat_id = ${chat} and user_id = ${user}`;
}
export async function markJoined(chat, user) {
  if (!sql) return void mem.joined.set(k(chat, user), Date.now());
  await sql`insert into modbot.members (chat_id, user_id) values (${chat}, ${user})
    on conflict (chat_id, user_id) do update set joined_at = now()`;
}
// Heures écoulées depuis l'arrivée, ou null si inconnu
export async function hoursSinceJoin(chat, user) {
  if (!sql) { const t = mem.joined.get(k(chat, user)); return t ? (Date.now() - t) / 3600000 : null; }
  const r = await sql`select extract(epoch from (now() - joined_at)) / 3600 as h from modbot.members where chat_id = ${chat} and user_id = ${user}`;
  return r.length ? Number(r[0].h) : null;
}
// Retourne le nombre de messages dans la fenêtre de 10 s
export async function bumpFlood(chat, user) {
  if (!sql) {
    const now = Date.now(); const a = (mem.flood.get(k(chat, user)) || []).filter(t => now - t < 10000); a.push(now);
    mem.flood.set(k(chat, user), a); return a.length;
  }
  const r = await sql`insert into modbot.flood (chat_id, user_id, window_start, count) values (${chat}, ${user}, now(), 1)
    on conflict (chat_id, user_id) do update set
      count = case when now() - modbot.flood.window_start > interval '10 seconds' then 1 else modbot.flood.count + 1 end,
      window_start = case when now() - modbot.flood.window_start > interval '10 seconds' then now() else modbot.flood.window_start end
    returning count`;
  return r[0].count;
}
export async function clearFlood(chat, user) {
  if (!sql) return void mem.flood.delete(k(chat, user));
  await sql`delete from modbot.flood where chat_id = ${chat} and user_id = ${user}`;
}

// ---- Limitation de débit (ex. réponses IA par membre) ----
export async function rateHit(key, windowSec, max) {
  if (!sql) {
    const now = Date.now(), a = (mem.flood.get("r:" + key) || []).filter(t => now - t < windowSec * 1000); a.push(now);
    mem.flood.set("r:" + key, a); return a.length <= max;
  }
  const r = await sql`insert into modbot.rate (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when now() - modbot.rate.window_start > make_interval(secs => ${windowSec}) then 1 else modbot.rate.count + 1 end,
      window_start = case when now() - modbot.rate.window_start > make_interval(secs => ${windowSec}) then now() else modbot.rate.window_start end
    returning count`;
  return r[0].count <= max;
}

// ---- Statistiques du rapport quotidien ----
export async function inc(key) {
  if (!sql) { const d = new Date().toISOString().slice(0, 10) + "|" + key; mem.flood.set("s:" + d, (mem.flood.get("s:" + d) || 0) + 1); return; }
  try { await sql`insert into modbot.stats (day, key, count) values (current_date, ${key}, 1)
    on conflict (day, key) do update set count = modbot.stats.count + 1`; } catch {}
}
export async function statsToday() {
  if (!sql) return null;
  const r = await sql`select key, count from modbot.stats where day = current_date order by count desc`;
  return r.map(x => [x.key, x.count]);
}

// ---- Mots interdits modifiables par les administrateurs ----
export async function listBanwords() {
  const env = (process.env.BANNED_WORDS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!sql) return [...new Set([...env, ...(mem.flood.get("bw") || [])])];
  const r = await sql`select word from modbot.banwords`;
  return [...new Set([...env, ...r.map(x => x.word)])];
}
export async function addBanword(w) {
  if (!sql) { mem.flood.set("bw", [...new Set([...(mem.flood.get("bw") || []), w])]); return; }
  await sql`insert into modbot.banwords (word) values (${w}) on conflict do nothing`;
}
export async function removeBanword(w) {
  if (!sql) { mem.flood.set("bw", (mem.flood.get("bw") || []).filter(x => x !== w)); return; }
  await sql`delete from modbot.banwords where word = ${w}`;
}
export const durable = !!sql;
