import postgres from "postgres";

// Stockage durable (Postgres/Supabase, schéma "modbot") si DATABASE_URL est défini, sinon mémoire locale.
const url = process.env.DATABASE_URL;
const sql = url ? postgres(url, { max: 1, idle_timeout: 5, connect_timeout: 2, prepare: false }) : null;

const mem = { warns: new Map(), joined: new Map(), flood: new Map() };
const k = (c, u) => `${c}:${u}`;
let storeErrorHandler;
let lastStoreAlert = 0;
let databaseUnavailableUntil = 0;
const DATABASE_RETRY_DELAY_MS = 30000;

export function setStoreErrorHandler(handler) {
  storeErrorHandler = handler;
}

function canUseDatabase() {
  return sql && Date.now() >= databaseUnavailableUntil;
}

async function reportStoreError(error) {
  const label = typeof error?.code === "string" ? `code ${error.code}` : error?.name || "erreur inconnue";
  console.error("Stockage Postgres indisponible :", label);
  databaseUnavailableUntil = Date.now() + DATABASE_RETRY_DELAY_MS;
  if (!storeErrorHandler || Date.now() - lastStoreAlert < 10 * 60 * 1000) return;
  lastStoreAlert = Date.now();
  try { await storeErrorHandler(label); }
  catch (notifyError) {
    console.error("Notification d'indisponibilité du stockage impossible :", notifyError?.name || "erreur inconnue");
  }
}

function addWarnInMemory(chat, user) {
  const n = (mem.warns.get(k(chat, user)) || 0) + 1;
  mem.warns.set(k(chat, user), n);
  return n;
}

function bumpFloodInMemory(chat, user) {
  const now = Date.now();
  const a = (mem.flood.get(k(chat, user)) || []).filter(t => now - t < 10000);
  a.push(now);
  mem.flood.set(k(chat, user), a);
  return a.length;
}

function rateHitInMemory(key, windowSec, max) {
  const now = Date.now();
  const a = (mem.flood.get("r:" + key) || []).filter(t => now - t < windowSec * 1000);
  a.push(now);
  mem.flood.set("r:" + key, a);
  return a.length <= max;
}

export async function addWarn(chat, user) {
  if (!canUseDatabase()) return addWarnInMemory(chat, user);
  try {
    const r = await sql`insert into modbot.warns (chat_id, user_id, count) values (${chat}, ${user}, 1)
      on conflict (chat_id, user_id) do update set count = modbot.warns.count + 1, updated_at = now() returning count`;
    return r[0].count;
  } catch (error) {
    await reportStoreError(error);
    return addWarnInMemory(chat, user);
  }
}
export async function resetWarns(chat, user) {
  if (!canUseDatabase()) return void mem.warns.delete(k(chat, user));
  try { await sql`delete from modbot.warns where chat_id = ${chat} and user_id = ${user}`; }
  catch (error) { await reportStoreError(error); mem.warns.delete(k(chat, user)); }
}
export async function markJoined(chat, user) {
  if (!canUseDatabase()) return void mem.joined.set(k(chat, user), Date.now());
  try {
    await sql`insert into modbot.members (chat_id, user_id) values (${chat}, ${user})
      on conflict (chat_id, user_id) do update set joined_at = now()`;
  } catch (error) {
    await reportStoreError(error);
    mem.joined.set(k(chat, user), Date.now());
  }
}
// Heures écoulées depuis l'arrivée, ou null si inconnu
export async function hoursSinceJoin(chat, user) {
  if (!canUseDatabase()) { const t = mem.joined.get(k(chat, user)); return t ? (Date.now() - t) / 3600000 : null; }
  try {
    const r = await sql`select extract(epoch from (now() - joined_at)) / 3600 as h from modbot.members where chat_id = ${chat} and user_id = ${user}`;
    return r.length ? Number(r[0].h) : null;
  } catch (error) {
    await reportStoreError(error);
    const t = mem.joined.get(k(chat, user));
    return t ? (Date.now() - t) / 3600000 : null;
  }
}
// Retourne le nombre de messages dans la fenêtre de 10 s
export async function bumpFlood(chat, user) {
  if (!canUseDatabase()) return bumpFloodInMemory(chat, user);
  try {
    const r = await sql`insert into modbot.flood (chat_id, user_id, window_start, count) values (${chat}, ${user}, now(), 1)
      on conflict (chat_id, user_id) do update set
        count = case when now() - modbot.flood.window_start > interval '10 seconds' then 1 else modbot.flood.count + 1 end,
        window_start = case when now() - modbot.flood.window_start > interval '10 seconds' then now() else modbot.flood.window_start end
      returning count`;
    return r[0].count;
  } catch (error) {
    await reportStoreError(error);
    return bumpFloodInMemory(chat, user);
  }
}
export async function clearFlood(chat, user) {
  if (!canUseDatabase()) return void mem.flood.delete(k(chat, user));
  try { await sql`delete from modbot.flood where chat_id = ${chat} and user_id = ${user}`; }
  catch (error) { await reportStoreError(error); mem.flood.delete(k(chat, user)); }
}

// ---- Limitation de débit (ex. réponses IA par membre) ----
export async function rateHit(key, windowSec, max) {
  if (!canUseDatabase()) return rateHitInMemory(key, windowSec, max);
  try {
    const r = await sql`insert into modbot.rate (key, window_start, count) values (${key}, now(), 1)
      on conflict (key) do update set
        count = case when now() - modbot.rate.window_start > make_interval(secs => ${windowSec}) then 1 else modbot.rate.count + 1 end,
        window_start = case when now() - modbot.rate.window_start > make_interval(secs => ${windowSec}) then now() else modbot.rate.window_start end
      returning count`;
    return r[0].count <= max;
  } catch (error) {
    await reportStoreError(error);
    return rateHitInMemory(key, windowSec, max);
  }
}

// ---- Statistiques du rapport quotidien ----
export async function inc(key) {
  if (!canUseDatabase()) { const d = new Date().toISOString().slice(0, 10) + "|" + key; mem.flood.set("s:" + d, (mem.flood.get("s:" + d) || 0) + 1); return; }
  try {
    await sql`insert into modbot.stats (day, key, count) values (current_date, ${key}, 1)
      on conflict (day, key) do update set count = modbot.stats.count + 1`;
  } catch (error) {
    await reportStoreError(error);
    const d = new Date().toISOString().slice(0, 10) + "|" + key;
    mem.flood.set("s:" + d, (mem.flood.get("s:" + d) || 0) + 1);
  }
}
export async function statsToday() {
  if (!canUseDatabase()) return null;
  try {
    const r = await sql`select key, count from modbot.stats where day = current_date order by count desc`;
    return r.map(x => [x.key, x.count]);
  } catch (error) {
    await reportStoreError(error);
    return null;
  }
}

function requirePostDatabase() {
  if (!canUseDatabase()) throw new Error("Stockage durable indisponible pour les publications.");
}

async function postQuery(label, query) {
  requirePostDatabase();
  try { return await query(); }
  catch (error) {
    await reportStoreError(error);
    throw new Error(label);
  }
}

export async function getRecentPosts(channel, limit = 30) {
  const safeLimit = Math.max(1, Math.min(30, Math.floor(Number(limit) || 30)));
  return postQuery("Historique des publications indisponible.", () =>
    sql`select id, channel, slot, kind, topic, body, status, message_id, created_at, posted_at
      from modbot.posts where channel = ${channel}
      order by created_at desc limit ${safeLimit}`
  );
}

export async function findPostForSlot(channel, slot, start, end) {
  const rows = await postQuery("Vérification du créneau indisponible.", () =>
    sql`select id, status from modbot.posts
      where channel = ${channel} and slot = ${slot}
        and created_at >= ${start} and created_at < ${end}
      order by created_at desc limit 1`
  );
  return rows[0] || null;
}

export async function createPost({ channel, slot, kind, topic, body, status }) {
  const rows = await postQuery("Enregistrement du brouillon impossible.", () =>
    sql`insert into modbot.posts (channel, slot, kind, topic, body, status)
      values (${channel}, ${slot}, ${kind}, ${topic}, ${body}, ${status})
      returning id, channel, slot, kind, topic, body, status, message_id, created_at, posted_at`
  );
  return rows[0];
}

export async function claimDraft(id) {
  const rows = await postQuery("Réservation du brouillon impossible.", () =>
    sql`update modbot.posts set status = 'publishing'
      where id = ${id} and status = 'draft'
      returning id, channel, slot, kind, topic, body, status, message_id, created_at, posted_at`
  );
  return rows[0] || null;
}

export async function updatePostStatus(id, status, messageId = null) {
  const rows = await postQuery("Mise à jour de la publication impossible.", () =>
    sql`update modbot.posts
      set status = ${status},
          message_id = coalesce(${messageId}, message_id),
          posted_at = case when ${status} = 'posted' then now() else posted_at end
      where id = ${id}
      returning id, channel, slot, kind, topic, body, status, message_id, created_at, posted_at`
  );
  return rows[0] || null;
}

export async function rejectDraft(id) {
  const rows = await postQuery("Rejet du brouillon impossible.", () =>
    sql`update modbot.posts set status = 'rejected'
      where id = ${id} and status = 'draft'
      returning id, channel, slot, kind, topic, body, status, message_id, created_at, posted_at`
  );
  return rows[0] || null;
}

const AUTOPOST_CONTROL_CHANNEL = "__autopost_control__";

export async function isAutopostPaused() {
  const rows = await postQuery("État des publications indisponible.", () =>
    sql`select topic from modbot.posts
      where channel = ${AUTOPOST_CONTROL_CHANNEL} and kind = 'control'
      order by created_at desc, id desc limit 1`
  );
  return rows[0]?.topic === "paused";
}

export async function setAutopostPaused(paused) {
  await postQuery("Modification de la pause impossible.", () =>
    sql`insert into modbot.posts (channel, slot, kind, topic, body, status)
      values (${AUTOPOST_CONTROL_CHANNEL}, 'control', 'control', ${paused ? "paused" : "active"},
        ${paused ? "Publications suspendues par un administrateur." : "Publications reprises par un administrateur."}, 'control')`
  );
}

export async function getPostsForDay(start, end) {
  return postQuery("Bilan des publications indisponible.", () =>
    sql`select channel, slot, kind, topic, status, created_at, posted_at
      from modbot.posts
      where (status = 'posted' and posted_at >= ${start} and posted_at < ${end})
         or (status = 'rejected' and created_at >= ${start} and created_at < ${end})
      order by coalesce(posted_at, created_at)`
  );
}

// ---- Mots interdits modifiables par les administrateurs ----
export async function listBanwords() {
  const env = (process.env.BANNED_WORDS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!canUseDatabase()) return [...new Set([...env, ...(mem.flood.get("bw") || [])])];
  try {
    const r = await sql`select word from modbot.banwords`;
    return [...new Set([...env, ...r.map(x => x.word)])];
  } catch (error) {
    await reportStoreError(error);
    return [...new Set([...env, ...(mem.flood.get("bw") || [])])];
  }
}
export async function addBanword(w) {
  if (!canUseDatabase()) { mem.flood.set("bw", [...new Set([...(mem.flood.get("bw") || []), w])]); return; }
  try { await sql`insert into modbot.banwords (word) values (${w}) on conflict do nothing`; }
  catch (error) {
    await reportStoreError(error);
    mem.flood.set("bw", [...new Set([...(mem.flood.get("bw") || []), w])]);
  }
}
export async function removeBanword(w) {
  if (!canUseDatabase()) { mem.flood.set("bw", (mem.flood.get("bw") || []).filter(x => x !== w)); return; }
  try { await sql`delete from modbot.banwords where word = ${w}`; }
  catch (error) {
    await reportStoreError(error);
    mem.flood.set("bw", (mem.flood.get("bw") || []).filter(x => x !== w));
  }
}
export const durable = !!sql;

// ---- Suivi des demandes (tickets) ----
const memTickets = new Map();
let memTicketSeq = 0;
export async function createTicket(t) {
  if (canUseDatabase()) {
    try {
      const r = await sql`insert into modbot.tickets (chat_id, thread_id, message_id, user_id, user_name, question, reason)
        values (${t.chat_id}, ${t.thread_id ?? null}, ${t.message_id}, ${t.user_id}, ${t.user_name ?? null}, ${t.question}, ${t.reason ?? null})
        on conflict (chat_id, message_id) do update set reason = excluded.reason returning id`;
      return r[0].id;
    } catch (error) { await reportStoreError(error); }
  }
  const id = ++memTicketSeq;
  memTickets.set(id, { id, status: "open", created_at: Date.now(), reminders: 0, ...t });
  return id;
}
export async function setTicketStatus(id, status, by) {
  if (canUseDatabase()) {
    try {
      const r = await sql`update modbot.tickets set status = ${status}, taken_by = coalesce(${by ?? null}, taken_by) where id = ${id} returning id`;
      return r.length > 0;
    } catch (error) { await reportStoreError(error); }
  }
  const t = memTickets.get(Number(id)); if (!t) return false;
  t.status = status; if (by) t.taken_by = by; return true;
}
export async function answerTicketByMessage(chat, messageId, by) {
  if (canUseDatabase()) {
    try {
      const r = await sql`update modbot.tickets set status = 'answered', taken_by = ${by ?? null}
        where chat_id = ${chat} and message_id = ${messageId} and status in ('open', 'taken') returning id`;
      return r.length ? r[0].id : null;
    } catch (error) { await reportStoreError(error); }
  }
  for (const t of memTickets.values()) if (t.chat_id === chat && t.message_id === messageId && ["open", "taken"].includes(t.status)) { t.status = "answered"; return t.id; }
  return null;
}
// Tickets ouverts depuis plus de `hours` heures et pas relancés depuis `gapHours` heures
export async function dueTickets(hours, gapHours, max = 5) {
  if (canUseDatabase()) {
    try {
      return await sql`select id, user_name, question, created_at, reminders from modbot.tickets
        where status = 'open' and created_at < now() - make_interval(hours => ${hours})
          and (last_reminder_at is null or last_reminder_at < now() - make_interval(hours => ${gapHours}))
          and reminders < 4 order by created_at limit ${max}`;
    } catch (error) { await reportStoreError(error); return []; }
  }
  const now = Date.now();
  return [...memTickets.values()].filter(t => t.status === "open" && now - t.created_at > hours * 3600000
    && (!t.last_reminder_at || now - t.last_reminder_at > gapHours * 3600000) && t.reminders < 4).slice(0, max);
}
export async function touchReminder(id) {
  if (canUseDatabase()) {
    try { await sql`update modbot.tickets set last_reminder_at = now(), reminders = reminders + 1 where id = ${id}`; return; }
    catch (error) { await reportStoreError(error); }
  }
  const t = memTickets.get(Number(id)); if (t) { t.last_reminder_at = Date.now(); t.reminders++; }
}
