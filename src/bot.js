import { Bot } from "grammy";
import { addWarn, resetWarns, markJoined, hoursSinceJoin, bumpFlood, clearFlood } from "./store.js";

const env = process.env;
export const bot = new Bot(env.BOT_TOKEN || "missing");

const DEFAULT_DOMAINS = "gnakry.africa,gnakrypay.com,gnakrysms.com,watshop.africa,popytech.com,t.me/GnakrySupport,t.me/GnakryPay,t.me/GnakrySMS,t.me/GnakryCard,t.me/GnakryTalent,t.me/WatsShop,t.me/GnakryDev";
const ALLOWED = (env.ALLOWED_DOMAINS || DEFAULT_DOMAINS).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
const NEW_H = Number(env.NEW_MEMBER_NO_LINK_HOURS || 24);
const MUTE_AT = Number(env.WARN_MUTE_AT || 3);
const BAN_AT = Number(env.WARN_BAN_AT || 5);
const MUTE_H = Number(env.MUTE_HOURS || 24);
const LOG = env.LOG_CHAT_ID || "";


const SPAM_WORDS = [
  /gagnez?\s+\d+/i, /investissez?\s+et\s+gagnez/i, /doubl(er|ez)\s+votre\s+(argent|capital)/i,
  /crypto\s*(giveaway|airdrop)/i, /forex\s+(signal|trading)/i, /\bcasino\b/i, /\bpari(s)?\s+sportifs?\b/i,
  /\bbet(ting)?\b.*\bbonus\b/i, /whatsapp\s*:?\s*\+?\d{8,}/i, /contactez[- ]moi\s+(en\s+)?priv[ée]/i,
  /\b(18\+|xxx|porn)\b/i, /\bclick\s+here\b/i, /pr[eê]t\s+(rapide|sans\s+garantie)/i
];

const luhn = (digits) => {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = +digits[i];
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
};
const hasCardNumber = (t) => {
  const m = t.replace(/[ -]/g, " ").match(/\b(?:\d[ ]?){13,19}\b/g) || [];
  return m.some(x => { const d = x.replace(/\s/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d); });
};
const hasSecret = (t) =>
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}/.test(t) ||
  /\bAKIA[0-9A-Z]{16}\b/.test(t) ||
  /\b(otp|pin|code\s+(re[cç]u|sms|de\s+(v[ée]rification|confirmation|s[ée]curit[ée])|secret))\b\D{0,25}\d{4,8}\b/i.test(t) ||
  /\b\d{4,8}\b\D{0,15}\b(est\s+)?(mon|le)\s+(otp|code\s+(re[cç]u|sms|de\s+v[ée]rification))/i.test(t) ||
  /(mot de passe|password|mdp)\s*[:=]/i.test(t);

function extractLinks(msg) {
  const text = msg.text || msg.caption || "";
  const ents = msg.entities || msg.caption_entities || [];
  const out = [];
  for (const e of ents) {
    if (e.type === "url") out.push(text.substr(e.offset, e.length));
    if (e.type === "text_link") out.push(e.url);
    if (e.type === "mention" && /bot$/i.test(text.substr(e.offset, e.length))) out.push("@bot");
  }
  const rx = /\b(?:https?:\/\/|www\.|t\.me\/|[a-z0-9-]+\.(?:com|net|org|io|app|xyz|ru|info|co|africa|gn|me|ly|cc|top|site|online|link|click)\b)\S*/gi;
  (text.match(rx) || []).forEach(l => out.push(l));
  return out;
}
const allowedLink = (l) => {
  const x = l.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
  return ALLOWED.some(a => x === a || x.startsWith(a + "/") || x.startsWith(a + "?") || x.endsWith("." + a));
};

async function isAdmin(ctx) {
  if (!ctx.from) return false;
  if (ctx.msg?.sender_chat && ctx.msg.sender_chat.id === ctx.chat.id) return true; // anonymous admin
  try {
    const m = await ctx.getChatMember(ctx.from.id);
    return m.status === "creator" || m.status === "administrator";
  } catch { return false; }
}
const mention = (u) => u.username ? `@${u.username}` : u.first_name;
async function log(text) { if (LOG) try { await bot.api.sendMessage(LOG, text); } catch {} }

async function punish(ctx, reason) {
  const n = await addWarn(ctx.chat.id, ctx.from.id);
  try { await ctx.deleteMessage(); } catch {}
  let action = `avertissement ${n}/${MUTE_AT}`;
  if (n >= BAN_AT) {
    try { await ctx.banChatMember(ctx.from.id); action = "banni"; } catch {}
  } else if (n >= MUTE_AT) {
    try {
      await ctx.restrictChatMember(ctx.from.id, { can_send_messages: false }, { until_date: Math.floor(Date.now() / 1000) + MUTE_H * 3600 });
      action = `réduit au silence ${MUTE_H} h`;
    } catch {}
  }
  const notice = await ctx.reply(`${mention(ctx.from)}, message supprimé : ${reason} (${action}).`, { message_thread_id: ctx.msg?.message_thread_id }).catch(() => null);
  if (notice) setTimeout(() => bot.api.deleteMessage(ctx.chat.id, notice.message_id).catch(() => {}), 15000);
  await log(`🛡️ ${ctx.chat.title}\nMembre : ${mention(ctx.from)} (${ctx.from.id})\nMotif : ${reason}\nAction : ${action}`);
}

// Les réponses du bot restent dans le sujet (topic) où la question a été posée.
bot.use(async (ctx, next) => {
  const tid = ctx.msg?.message_thread_id;
  if (tid && ctx.msg?.is_topic_message) {
    const r = ctx.reply.bind(ctx);
    ctx.reply = (t, o = {}) => r(t, { message_thread_id: tid, ...o });
  }
  await next();
});

// Supprime les messages de service (arrivées/départs) pour garder les sujets propres, et suit les nouveaux membres.
bot.on("message:new_chat_members", async (ctx) => {
  for (const u of ctx.msg.new_chat_members) await markJoined(ctx.chat.id, u.id);
  try { await ctx.deleteMessage(); } catch {}
});
bot.on("message:left_chat_member", async (ctx) => { try { await ctx.deleteMessage(); } catch {} });
bot.on("chat_member", async (ctx) => {
  const u = ctx.chatMember.new_chat_member;
  if (u.status === "member") await markJoined(ctx.chat.id, u.user.id);
});

// Commandes d'administration
const target = (ctx) => ctx.msg.reply_to_message?.from;
bot.command("warn", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return ctx.reply("Répondez au message du membre avec /warn.");
  const n = await addWarn(ctx.chat.id, t.id);
  await ctx.reply(`${mention(t)} : avertissement ${n}/${MUTE_AT}.`);
});
bot.command("mute", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return ctx.reply("Répondez au message du membre avec /mute [heures].");
  const h = Number(ctx.match) || MUTE_H;
  await ctx.restrictChatMember(t.id, { can_send_messages: false }, { until_date: Math.floor(Date.now() / 1000) + h * 3600 });
  await ctx.reply(`${mention(t)} est réduit au silence ${h} h.`);
});
bot.command("unmute", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return;
  await ctx.restrictChatMember(t.id, { can_send_messages: true, can_send_other_messages: true, can_add_web_page_previews: true, can_send_polls: true });
  await resetWarns(ctx.chat.id, t.id);
  await ctx.reply(`${mention(t)} peut de nouveau écrire.`);
});
bot.command("ban", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return ctx.reply("Répondez au message du membre avec /ban.");
  await ctx.banChatMember(t.id); await ctx.reply(`${mention(t)} est banni.`);
});
bot.command("unban", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return;
  await ctx.unbanChatMember(t.id, { only_if_banned: true }); await ctx.reply(`${mention(t)} est débanni.`);
});
bot.command("resetwarns", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const t = target(ctx); if (!t) return;
  await resetWarns(ctx.chat.id, t.id); await ctx.reply(`Avertissements de ${mention(t)} remis à zéro.`);
});
bot.command("regles", (ctx) => ctx.reply(
  "Règles de l'espace GNAKRY :\n1. Postez dans le sujet de votre produit.\n2. Ne partagez jamais mot de passe, clé API, code reçu par SMS ou numéro de carte.\n3. Pas de publicité, ni de liens non sollicités.\n4. Restez courtois.\nL'équipe répond chaque jour de 10h à minuit."
));
bot.command("start", (ctx) => ctx.chat.type === "private" ? ctx.reply("Je modère les espaces d'échange GNAKRY. Pour une question, rejoignez t.me/GnakrySupport.") : null);

// Modération des messages
bot.on(["message", "edited_message"], async (ctx) => {
  const msg = ctx.msg;
  if (!ctx.chat || ctx.chat.type === "private" || !ctx.from) return;
  if (msg.new_chat_members || msg.left_chat_member || msg.pinned_message || msg.forum_topic_created) return;
  if (ctx.from.is_bot || (await isAdmin(ctx))) return;

  const text = msg.text || msg.caption || "";
  // 1. Données sensibles : suppression + alerte de sécurité
  if (hasCardNumber(text) || hasSecret(text)) {
    try { await ctx.deleteMessage(); } catch {}
    const n = await ctx.reply(`${mention(ctx.from)}, votre message a été supprimé pour votre sécurité : ne partagez jamais ici de mot de passe, clé API, code reçu par SMS ou numéro de carte.`, { message_thread_id: msg.message_thread_id }).catch(() => null);
    if (n) setTimeout(() => bot.api.deleteMessage(ctx.chat.id, n.message_id).catch(() => {}), 20000);
    await log(`🔐 Donnée sensible supprimée dans ${ctx.chat.title} (${mention(ctx.from)}).`);
    return;
  }

  // 2. Transferts depuis d'autres canaux
  if (msg.forward_origin && msg.forward_origin.type === "channel") return punish(ctx, "transfert depuis un autre canal");

  // 3. Liens : refusés sauf domaines autorisés ; interdits aux nouveaux membres
  const links = extractLinks(msg);
  if (links.length) {
    const bad = links.filter(l => !allowedLink(l));
    if (bad.length) return punish(ctx, "lien non autorisé");
    const age = await hoursSinceJoin(ctx.chat.id, ctx.from.id);
    if (age !== null && age < NEW_H) return punish(ctx, `liens interdits pendant ${NEW_H} h après l'arrivée`);
  }

  // 4. Spam par mots-clés
  if (SPAM_WORDS.some(r => r.test(text))) return punish(ctx, "message promotionnel / indésirable");

  // 5. Majuscules excessives
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (letters.length > 25 && letters.replace(/[^A-ZÀ-Ý]/g, "").length / letters.length > 0.8) return punish(ctx, "trop de majuscules");

  // 6. Flood : plus de 6 messages en 10 s
  if ((await bumpFlood(ctx.chat.id, ctx.from.id)) > 6) { await clearFlood(ctx.chat.id, ctx.from.id); return punish(ctx, "envoi trop rapide (flood)"); }
});

bot.catch((e) => console.error("Erreur bot :", e.error?.message || e));
export const allowedUpdates = ["message", "edited_message", "chat_member", "my_chat_member"];
