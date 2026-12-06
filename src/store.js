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
