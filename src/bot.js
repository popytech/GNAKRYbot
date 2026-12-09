import { Bot } from "grammy";
import { addWarn, resetWarns, markJoined, hoursSinceJoin, bumpFlood, clearFlood, rateHit, inc, listBanwords, addBanword, removeBanword, setStoreErrorHandler } from "./store.js";
import { askCM, aiEnabled } from "./ai.js";
import { registerFeatures, openTicket, markAnsweredByAdminReply, feedbackKeyboard, askInterest } from "./features.js";
import { CHANNELS, resolveChannel } from "./channels.js";
import { approveDraft, checkChannelAccess, createPublication, getAutopostMode, rejectPublicationDraft, setPublicationPause } from "./autopost.js";

const env = process.env;
export const bot = new Bot(env.BOT_TOKEN || "missing", { client: { timeoutSeconds: 5 } });

const DEFAULT_DOMAINS = "gnakry.africa,gnakrypay.com,gnakrysms.com,watshop.africa,popytech.com,t.me/GnakrySupport,t.me/GnakryPay,t.me/GnakrySMS,t.me/GnakryCard,t.me/GnakryTalent,t.me/WatsShop,t.me/GnakryDev";
const ALLOWED = (env.ALLOWED_DOMAINS || DEFAULT_DOMAINS).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
const NEW_H = Number(env.NEW_MEMBER_NO_LINK_HOURS || 24);
const MUTE_AT = Number(env.WARN_MUTE_AT || 3);
const BAN_AT = Number(env.WARN_BAN_AT || 5);
const MUTE_H = Number(env.MUTE_HOURS || 24);
const BAN_ON_LINK = String(env.BAN_ON_LINK ?? "true").trim().toLowerCase() === "true";
const BAN_ON_SPAM = String(env.BAN_ON_SPAM ?? "true").trim().toLowerCase() === "true";


const SPAM_WORDS = [
  /gagnez?\s+\d+/i, /investissez?\s+et\s+gagnez/i, /doubl(er|ez)\s+votre\s+(argent|capital)/i,
  /crypto\s*(giveaway|airdrop)/i, /forex\s+(signal|trading)/i, /\bcasino\b/i, /\bpari(s)?\s+sportifs?\b/i,
  /\bbet(ting)?\b.*\bbonus\b/i, /whatsapp\s*:?\s*\+?\d{8,}/i, /contactez[- ]moi\s+(en\s+)?priv[ée]/i,
  /\b(18\+|xxx|porn)\b/i, /\bclick\s+here\b/i, /pr[eê]t\s+(rapide|sans\s+garantie)/i,
  /\b(?:argent|revenu|profit|rendement)\s+(?:facile|rapide|garanti)\b/i,
  /\b(?:investissement|placement)\s+sans\s+risque\b/i,
  /\b(?:offre|cadeau)\s+(?:exclusi(?:ve|f)|gratuit(?:e)?)\b.{0,80}\b(?:cliquez|inscrivez-vous|contactez)\b/i,
  /\b(?:récupér(?:er|ation)|débloqu(?:er|age))\s+(?:votre\s+)?(?:compte|argent|fonds)\b.{0,80}\b(?:frais|paiement|avance)\b/i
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
export const hasCardNumber = (t) => {
  const m = t.replace(/[ -]/g, " ").match(/\b(?:\d[ ]?){13,19}\b/g) || [];
  return m.some(x => { const d = x.replace(/\s/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d); });
};
export const hasSecret = (t) =>
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}/.test(t) ||
  /\bAKIA[0-9A-Z]{16}\b/.test(t) ||
  /\b(otp|pin|code\s+(re[cç]u|sms|de\s+(v[ée]rification|confirmation|s[ée]curit[ée])|secret))\b\D{0,25}\d{4,8}\b/i.test(t) ||
  /\b\d{4,8}\b\D{0,15}\b(est\s+)?(mon|le)\s+(otp|code\s+(re[cç]u|sms|de\s+v[ée]rification))/i.test(t) ||
  /(mot de passe|password|mdp)\s*[:=]/i.test(t);

export function extractLinks(msg) {
  const text = msg.text || msg.caption || "";
  const ents = msg.entities || msg.caption_entities || [];
  const out = [];
  for (const e of ents) {
    if (e.type === "url") out.push(text.substring(e.offset, e.offset + e.length));
    if (e.type === "text_link") out.push(e.url);
    if (e.type === "mention" && /bot$/i.test(text.substring(e.offset, e.offset + e.length))) out.push("@bot");
  }
  const rx = /\b(?:https?:\/\/|www\.|t\.me\/|(?:[a-z0-9-]+\.)+[a-z]{2,})\S*/gi;
  for (const match of text.matchAll(rx)) {
    if (match.index > 0 && text[match.index - 1] === "@") continue;
    out.push(match[0].replace(/[),.!?;:]+$/g, ""));
  }
  return out;
}
export function allowedLink(link) {
  const raw = String(link || "").trim();
  if (!raw || raw === "@bot") return false;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); }
  catch { return false; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
  return ALLOWED.some((entry) => {
    const [allowedHost, ...allowedPath] = entry.split("/");
    if (host !== allowedHost) return false;
    const prefix = allowedPath.join("/");
    return !prefix || path === prefix || path.startsWith(prefix + "/");
  });
}

async function isAdmin(ctx) {
  if (!ctx.from) return false;
  if (ctx.msg?.sender_chat && ctx.msg.sender_chat.id === ctx.chat.id) return true; // anonymous admin
  try {
    const m = await ctx.getChatMember(ctx.from.id);
    return m.status === "creator" || m.status === "administrator";
  } catch (error) {
    console.error("Vérification des droits Telegram impossible :", error?.name || "erreur inconnue");
    await teamNotify(ctx, "Vérification des droits d'administration impossible");
    return null;
  }
}
async function isChatAdmin(ctx, userId) {
  try {
    const member = await ctx.api.getChatMember(ctx.chat.id, userId);
    return member.status === "creator" || member.status === "administrator";
  } catch (error) {
    console.error("Vérification du nouveau membre impossible :", error?.name || "erreur inconnue");
    await teamNotify(ctx, "Vérification des droits du nouveau membre impossible");
    return null;
  }
}
async function isTeamAdmin(ctx) {
  if (!env.LOG_CHAT_ID || String(ctx.chat?.id) !== String(env.LOG_CHAT_ID)) return false;
  return (await isAdmin(ctx)) === true;
}
const mention = (u) => u.username ? `@${u.username}` : u.first_name;
function scheduleCleanup(task, delay) {
  const timer = setTimeout(task, delay);
  timer.unref?.();
}
async function log(text) {
  if (!env.LOG_CHAT_ID) return;
  try { await bot.api.sendMessage(env.LOG_CHAT_ID, text); }
  catch (error) { console.error("Envoi du journal Telegram impossible :", error?.name || "erreur inconnue"); }
}

async function punish(ctx, reason) {
  const n = await addWarn(ctx.chat.id, ctx.from.id);
  await inc("supprimé : " + reason);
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
  if (notice) scheduleCleanup(() => bot.api.deleteMessage(ctx.chat.id, notice.message_id).catch(() => {}), 15000);
  await log(`🛡️ ${ctx.chat.title}\nMembre : ${mention(ctx.from)} (${ctx.from.id})\nMotif : ${reason}\nAction : ${action}`);
}

async function banForModeration(ctx, reason) {
  try { await ctx.deleteMessage(); }
  catch (error) { console.error("Suppression du message à modérer impossible :", error?.name || "erreur inconnue"); }

  try {
    await ctx.banChatMember(ctx.from.id);
  } catch (error) {
    console.error("Bannissement immédiat impossible :", error?.message || error?.name || "erreur inconnue");
    await inc(`supprimé : ${reason}`);
    await teamNotify(ctx, ctx.msg.text || ctx.msg.caption || "", `Bannissement impossible (${reason}) : vérifiez que le bot est administrateur et a le droit de bannir des membres`);
    const notice = await ctx.reply(`${mention(ctx.from)}, le message a été supprimé, mais je n'ai pas pu vous bannir. L'équipe a été alertée ; le bot doit être administrateur avec le droit de bannir des membres.`, { message_thread_id: ctx.msg?.message_thread_id }).catch((replyError) => {
      console.error("Notification d'échec de bannissement impossible :", replyError?.name || "erreur inconnue");
      return null;
    });
    if (notice) scheduleCleanup(() => bot.api.deleteMessage(ctx.chat.id, notice.message_id).catch(() => {}), 15000);
    await log(`⚠️ ${ctx.chat.title}\nMembre : ${mention(ctx.from)} (${ctx.from.id})\nMotif : ${reason}\nAction : message supprimé, bannissement impossible — vérifier les droits d'administration du bot`);
    return;
  }

  await inc(`banni : ${reason}`);
  const notice = await ctx.reply(`${mention(ctx.from)} a été banni définitivement : ${reason}.`, { message_thread_id: ctx.msg?.message_thread_id }).catch((error) => {
    console.error("Notification du bannissement impossible :", error?.name || "erreur inconnue");
    return null;
  });
  if (notice) scheduleCleanup(() => bot.api.deleteMessage(ctx.chat.id, notice.message_id).catch(() => {}), 15000);
  await log(`⛔ ${ctx.chat.title}\nMembre : ${mention(ctx.from)} (${ctx.from.id})\nMotif : ${reason}\nAction : banni définitivement`);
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

const seenUpdates = new Map();
const inFlightUpdates = new Set();
const UPDATE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SEEN_UPDATES = 10000;
bot.use(async (ctx, next) => {
  const id = ctx.update.update_id;
  if (!Number.isSafeInteger(id)) return next();
  const now = Date.now();
  for (const [seenId, time] of seenUpdates) {
    if (now - time <= UPDATE_TTL_MS) break;
    seenUpdates.delete(seenId);
  }
  if (seenUpdates.has(id) || inFlightUpdates.has(id)) return;
  inFlightUpdates.add(id);
  try {
    await next();
    seenUpdates.set(id, now);
    while (seenUpdates.size > MAX_SEEN_UPDATES) seenUpdates.delete(seenUpdates.keys().next().value);
  } finally {
    inFlightUpdates.delete(id);
  }
});

// Supprime les messages de service (arrivées/départs) pour garder les sujets propres, et suit les nouveaux membres.
// Bienvenue + vérification : le nouveau membre est mis en lecture seule jusqu'à ce qu'il clique sur le bouton.
async function welcome(ctx, u) {
  if (u.is_bot) return;
  if ((await isChatAdmin(ctx, u.id)) !== false) return;
  if (!(await rateHit(`welcome:${ctx.chat.id}:${u.id}`, 60, 1))) return;
  await markJoined(ctx.chat.id, u.id);
  await inc("nouveaux membres");
  let restricted = true;
  try { await ctx.api.restrictChatMember(ctx.chat.id, u.id, { can_send_messages: false }); }
  catch (error) {
    restricted = false;
    console.error("Restriction du nouveau membre impossible :", error?.name || "erreur inconnue");
    await teamNotify(ctx, "Restriction du nouveau membre impossible");
  }
  const m = await ctx.api.sendMessage(ctx.chat.id,
    `Bienvenue ${mention(u)} dans l'espace d'échange GNAKRY !\n${restricted ? "Pour écrire ici, cliquez sur le bouton ci-dessous, puis posez votre question dans le sujet de votre produit." : "La vérification n'a pas pu être activée ; l'équipe a été alertée."} L'équipe répond chaque jour de 10h à minuit. Tapez /regles pour lire les règles.`,
    { reply_markup: { inline_keyboard: [[{ text: "✅ Je ne suis pas un robot", callback_data: "verif:" + u.id }]] } }
  ).catch(() => null);
  if (m) scheduleCleanup(() => ctx.api.deleteMessage(ctx.chat.id, m.message_id).catch(() => {}), 55000);
}
bot.on("message:new_chat_members", async (ctx) => {
  for (const u of ctx.msg.new_chat_members) await welcome(ctx, u);
  try { await ctx.deleteMessage(); } catch {}
});

export async function handleDraftAction(ctx, action, id, {
  publish = approveDraft,
  reject = rejectPublicationDraft
} = {}) {
  if (!(await isTeamAdmin(ctx))) {
    return ctx.answerCallbackQuery({ text: "Action réservée aux administrateurs du groupe d'équipe.", show_alert: true });
  }
  try {
    const result = action === "publish" ? await publish(id, { api: bot.api }) : await reject(id);
    if (!result) return ctx.answerCallbackQuery({ text: "Ce brouillon a déjà été traité.", show_alert: true });
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    const message = action === "publish"
      ? result.status === "posted" ? `Publication envoyée sur ${result.channel}.` : `Échec de publication sur ${result.channel}.`
      : `Brouillon rejeté : ${result.topic}.`;
    return ctx.answerCallbackQuery({ text: message, show_alert: result.status === "failed" || result.status === "sent_status_unknown" });
  } catch (error) {
    console.error("Traitement du brouillon impossible :", error?.name || "erreur inconnue");
    return ctx.answerCallbackQuery({ text: "Le brouillon n'a pas pu être traité. Vérifiez les droits du bot et la base.", show_alert: true });
  }
}

bot.on("callback_query:data", async (ctx, next) => {
  const d = ctx.callbackQuery.data || "";
  if (d.startsWith("post:") || d.startsWith("reject:")) {
    return handleDraftAction(ctx, d.startsWith("post:") ? "publish" : "reject", d.slice(d.indexOf(":") + 1));
  }
  if (!d.startsWith("verif:")) return next();
  if (String(ctx.from.id) !== d.slice(6)) return ctx.answerCallbackQuery({ text: "Ce bouton est réservé au nouveau membre.", show_alert: true });
  try {
    const chat = await ctx.api.getChat(ctx.chat.id);
    const p = chat.permissions || {};
    await ctx.api.restrictChatMember(ctx.chat.id, ctx.from.id, {
      can_send_messages: true, can_send_audios: p.can_send_audios ?? true, can_send_documents: p.can_send_documents ?? true,
      can_send_photos: p.can_send_photos ?? true, can_send_videos: p.can_send_videos ?? true, can_send_video_notes: p.can_send_video_notes ?? true,
      can_send_voice_notes: p.can_send_voice_notes ?? true, can_send_polls: p.can_send_polls ?? true,
      can_send_other_messages: p.can_send_other_messages ?? true, can_add_web_page_previews: p.can_add_web_page_previews ?? false
    });
    await inc("membres vérifiés");
    await ctx.answerCallbackQuery({ text: "Merci, vous pouvez écrire.", show_alert: false });
    await ctx.deleteMessage().catch(() => {});
    await askInterest(bot, ctx);
  } catch { await ctx.answerCallbackQuery({ text: "Une erreur est survenue, réessayez.", show_alert: true }); }
});
registerFeatures(bot, { isAdmin });
bot.on("message:left_chat_member", async (ctx) => { try { await ctx.deleteMessage(); } catch {} });
bot.on("chat_member", async (ctx) => {
  const u = ctx.chatMember.new_chat_member;
  if (u.status === "member" && ctx.chatMember.old_chat_member.status !== "member" && ctx.chatMember.old_chat_member.status !== "restricted") await welcome(ctx, u.user);
});

// Commandes d'administration
const target = (ctx) => ctx.msg.reply_to_message?.from;
bot.command("id", async (ctx) => {
  if (ctx.chat.type === "private" || !(await isAdmin(ctx))) return;
  await ctx.reply(`ID de ce groupe : ${ctx.chat.id}.`);
});
bot.command("post", async (ctx) => {
  if (!(await isTeamAdmin(ctx))) return ctx.reply("Commande réservée aux administrateurs du groupe d'équipe.");
  const channel = resolveChannel(ctx.match);
  if (!channel) return ctx.reply(`Indiquez une chaîne : ${CHANNELS.map((item) => item.key).join(", ")}.`);
  if (!channel.target) return ctx.reply(`${channel.name} n'est pas configurée : ajoutez sa variable d'environnement.`);
  try {
    const result = await createPublication(channel, { api: bot.api, slot: "manual", kind: "feature", mode: getAutopostMode() });
    if (result.status === "not_admin") return ctx.reply(`Je ne suis pas administrateur publiant de ${channel.name}.`);
    if (result.status === "draft") return ctx.reply(`Brouillon envoyé pour validation : ${result.topic}.`);
    if (result.status === "posted") return ctx.reply(`Publication envoyée sur ${channel.name} : ${result.topic}.`);
    return ctx.reply(`La publication n'a pas abouti (${result.status}).`);
  } catch (error) {
    console.error("Génération manuelle impossible :", error?.name || "erreur inconnue");
    return ctx.reply("La publication n'a pas pu être préparée. Vérifiez la base, la clé IA et le groupe d'équipe.");
  }
});
bot.command("verifier_chaines", async (ctx) => {
  if (!(await isTeamAdmin(ctx))) return ctx.reply("Commande réservée aux administrateurs du groupe d'équipe.");
  try {
    const results = await checkChannelAccess(bot.api);
    const lines = results.map((item) => {
      const state = item.status === "ready" ? "✅ administrateur publiant"
        : item.status === "not_admin" ? "❌ bot non administrateur publiant"
          : item.status === "not_configured" ? "⚠️ identifiant manquant"
            : "⚠️ vérification impossible";
      return `• ${item.channel} : ${state}`;
    });
    await ctx.reply(`Accès aux chaînes :\n${lines.join("\n")}`);
  } catch (error) {
    console.error("Vérification des chaînes impossible :", error?.name || "erreur inconnue");
    await ctx.reply("La vérification des chaînes n'a pas abouti. Vérifiez le token du bot et réessayez.");
  }
});
bot.command("pause", async (ctx) => {
  if (!(await isTeamAdmin(ctx))) return ctx.reply("Commande réservée aux administrateurs du groupe d'équipe.");
  try {
    await setPublicationPause(true);
    await ctx.reply("Publications automatiques suspendues.");
  } catch (error) {
    console.error("Mise en pause des publications impossible :", error?.name || "erreur inconnue");
    await ctx.reply("Impossible de suspendre les publications : vérifiez la base de données.");
  }
});
bot.command("reprendre", async (ctx) => {
  if (!(await isTeamAdmin(ctx))) return ctx.reply("Commande réservée aux administrateurs du groupe d'équipe.");
  try {
    await setPublicationPause(false);
    await ctx.reply("Publications automatiques reprises.");
  } catch (error) {
    console.error("Reprise des publications impossible :", error?.name || "erreur inconnue");
    await ctx.reply("Impossible de reprendre les publications : vérifiez la base de données.");
  }
});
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
  if (t.id === bot.botInfo?.id) return ctx.reply("Je ne peux pas me bannir moi-même.");
  try { await ctx.banChatMember(t.id); }
  catch (error) {
    console.error("Bannissement manuel impossible :", error?.name || "erreur inconnue");
    return ctx.reply("Je n'ai pas pu bannir ce membre. Vérifiez mes droits dans le groupe.");
  }
  await ctx.reply(`${mention(t)} est banni.`);
});
bot.command("modstatus", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  try {
    const me = await ctx.api.getMe();
    const member = await ctx.api.getChatMember(ctx.chat.id, me.id);
    const canBan = member.status === "creator" || (member.status === "administrator" && member.can_restrict_members === true);
    const canDelete = member.status === "creator" || (member.status === "administrator" && member.can_delete_messages === true);
    await ctx.reply(
      `État de modération du bot :\n` +
      `Administrateur : ${member.status === "creator" || member.status === "administrator" ? "oui" : "non"}\n` +
      `Droit de bannir : ${canBan ? "oui" : "NON — à activer"}\n` +
      `Droit de supprimer les messages : ${canDelete ? "oui" : "NON — à activer"}\n` +
      `Bannissement immédiat liens non autorisés : ${BAN_ON_LINK ? "activé" : "désactivé"}\n` +
      `Bannissement immédiat spam/fraude détectés : ${BAN_ON_SPAM ? "activé" : "désactivé"}`
    );
  } catch (error) {
    console.error("Diagnostic des droits de modération impossible :", error?.message || error?.name || "erreur inconnue");
    await ctx.reply("Je n'ai pas pu vérifier mes droits Telegram. Vérifiez que le bot est dans ce groupe et administrateur.");
  }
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
bot.command("banword", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const w = String(ctx.match || "").trim().toLowerCase();
  if (w.length < 3) return ctx.reply("Usage : /banword mot (3 lettres minimum).");
  await addBanword(w); await ctx.reply(`« ${w} » est maintenant interdit.`);
});
bot.command("unbanword", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const w = String(ctx.match || "").trim().toLowerCase();
  await removeBanword(w); await ctx.reply(`« ${w} » n'est plus interdit.`);
});
bot.command("banwords", async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const l = await listBanwords(); await ctx.reply(l.length ? "Mots interdits : " + l.join(", ") : "Aucun mot interdit personnalisé.");
});
bot.command("regles", (ctx) => ctx.reply(
  "Règles de l'espace GNAKRY :\n1. Postez dans le sujet de votre produit.\n2. Ne partagez jamais mot de passe, clé API, code reçu par SMS ou numéro de carte.\n3. Pas de publicité ni de liens non autorisés ; leur envoi entraîne un bannissement définitif.\n4. Restez courtois.\nL'équipe répond chaque jour de 10h à minuit."
));
bot.command("start", (ctx) => ctx.chat.type === "private" ? ctx.reply("Bonjour, je suis l'assistant GNAKRY. Posez-moi votre question sur GnakryPay, GNAKRYSMS, GNAKRYCARD, GNAKRYTALENT, WatsShop, Témoin ou GNAKRY DEV. L'équipe répond aussi chaque jour de 10h à minuit sur t.me/GnakrySupport.") : null);

// Modération des messages

const QUESTION = /\?|^(comment|combien|quand|où|ou est|est-ce|pourquoi|quel|quelle|quels|quelles|puis-je|peut-on|peux-tu|pouvez|c'est quoi|qu'est|y a-t-il|existe|je veux|je voudrais|besoin|aide|bonjour.*(info|renseign))/i;
async function teamNotify(ctx, text, reason) {
  const chat = process.env.LOG_CHAT_ID;
  if (!chat) {
    console.warn("LOG_CHAT_ID absent : notification équipe non envoyée.");
    return;
  }
  const c = ctx.chat, m = ctx.msg;
  const link = c.type !== "private" && c.username ? `https://t.me/${c.username}/${m.message_thread_id ? m.message_thread_id + "/" : ""}${m.message_id}` : "";
  try {
    await bot.api.sendMessage(chat, `📨 À traiter par l'équipe\nDe : ${ctx.from ? mention(ctx.from) : "membre"}${c.type === "private" ? " (message privé)" : ` dans ${c.title || ""}`}\nMotif : ${reason || "question sans réponse certaine"}\nMessage : ${text.slice(0, 500)}${link ? "\nLien : " + link : ""}`);
  } catch (error) {
    console.error("Transmission à l'équipe impossible :", error?.name || "erreur inconnue");
  }
}
let lastStoreAlert = 0;
setStoreErrorHandler(async (label) => {
  if (!env.LOG_CHAT_ID || Date.now() - lastStoreAlert < 10 * 60 * 1000) return;
  lastStoreAlert = Date.now();
  try { await bot.api.sendMessage(env.LOG_CHAT_ID, `⚠️ Base de données indisponible (${label}). Le bot utilise temporairement son stockage mémoire.`); }
  catch (error) { console.error("Alerte base de données non envoyée :", error?.name || "erreur inconnue"); }
});
async function cmAnswer(ctx, text) {
  if (!aiEnabled) {
    await teamNotify(ctx, text, "assistant IA non configuré");
    await ctx.reply("Je transmets votre question à l'équipe, qui vous répond ici chaque jour de 10h à minuit.");
    return;
  }
  if (!(await rateHit("ai:" + ctx.from.id, 3600, 8))) return;
  const topic = ctx.msg.reply_to_message?.forum_topic_created?.name;
  const replyTo = ctx.msg.reply_to_message?.from?.id === bot.botInfo?.id ? ctx.msg.reply_to_message.text : undefined;
  try {
    await ctx.replyWithChatAction("typing").catch(() => {});
    const r = await askCM(text, { topic, replyTo });
    if (r.escalate) { await inc("questions transmises à l'équipe"); const tid = await openTicket(bot, ctx, text, r.reason); if (!tid) await teamNotify(ctx, text, r.reason); }
    else await inc("réponses automatiques");
    const out = r.text || "Je transmets votre question à l'équipe, qui vous répond ici chaque jour de 10h à minuit.";
    await ctx.reply(out, { reply_parameters: { message_id: ctx.msg.message_id, allow_sending_without_reply: true }, ...(r.escalate || !r.text ? {} : { reply_markup: feedbackKeyboard(ctx.from.id) }) });
  } catch (e) {
    console.error("Assistant CM indisponible :", e?.name || "erreur inconnue");
    await teamNotify(ctx, text, "assistant indisponible");
    await ctx.reply("Je rencontre un problème technique ; l'équipe est prévenue et vous répondra ici.").catch((error) => {
      console.error("Réponse de secours impossible :", error?.name || "erreur inconnue");
    });
  }
}

bot.on(["message", "edited_message"], async (ctx) => {
  const msg = ctx.msg;
  if (!ctx.chat || !ctx.from) return;
  if (ctx.chat.type === "private") {
    const t = msg.text || "";
    if (ctx.update.edited_message || !t || t.startsWith("/")) return;
    return cmAnswer(ctx, t);
  }
  if (msg.new_chat_members || msg.left_chat_member || msg.pinned_message || msg.forum_topic_created) return;
  if (ctx.from.is_bot) return;
  if ((await isAdmin(ctx)) !== false) { await markAnsweredByAdminReply(ctx); return; }

  const text = msg.text || msg.caption || "";
  // 1. Données sensibles : suppression + alerte de sécurité
  if (hasCardNumber(text) || hasSecret(text)) {
    try { await ctx.deleteMessage(); } catch {}
    const n = await ctx.reply(`${mention(ctx.from)}, votre message a été supprimé pour votre sécurité : ne partagez jamais ici de mot de passe, clé API, code reçu par SMS ou numéro de carte.`, { message_thread_id: msg.message_thread_id }).catch(() => null);
    if (n) scheduleCleanup(() => bot.api.deleteMessage(ctx.chat.id, n.message_id).catch(() => {}), 20000);
    await log(`🔐 Donnée sensible supprimée dans ${ctx.chat.title} (${mention(ctx.from)}).`);
    return;
  }

  // 2. Transferts depuis d'autres canaux
  if (msg.forward_origin && msg.forward_origin.type === "channel") return punish(ctx, "transfert depuis un autre canal");

  // 3. Liens : refusés sauf domaines autorisés ; interdits aux nouveaux membres
  const links = extractLinks(msg);
  if (links.length) {
    const bad = links.filter(l => !allowedLink(l));
    if (bad.length) return BAN_ON_LINK
      ? banForModeration(ctx, "envoi d'un lien non autorisé")
      : punish(ctx, "lien non autorisé");
    const age = await hoursSinceJoin(ctx.chat.id, ctx.from.id);
    if (age !== null && age < NEW_H) return punish(ctx, `liens interdits pendant ${NEW_H} h après l'arrivée`);
  }

  // 4. Spam par mots-clés
  if (SPAM_WORDS.some(r => r.test(text))) return BAN_ON_SPAM
    ? banForModeration(ctx, "message frauduleux ou spam")
    : punish(ctx, "message promotionnel / indésirable");

  // 4b. Mots interdits (liste modifiable avec /banword)
  const low = text.toLowerCase();
  if ((await listBanwords()).some(w => low.includes(w))) return BAN_ON_SPAM
    ? banForModeration(ctx, "motif de spam interdit")
    : punish(ctx, "mot interdit");

  // 5. Majuscules excessives
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (letters.length > 25 && letters.replace(/[^A-ZÀ-Ý]/g, "").length / letters.length > 0.8) return punish(ctx, "trop de majuscules");

  // 6. Flood : plus de 6 messages en 10 s
  if ((await bumpFlood(ctx.chat.id, ctx.from.id)) > 6) { await clearFlood(ctx.chat.id, ctx.from.id); return punish(ctx, "envoi trop rapide (flood)"); }

  // 7. Réponse du CM automatique aux vraies questions (jamais sur les modifications de message)
  if (ctx.update.edited_message || text.length < 8) return;
  const mentioned = bot.botInfo && new RegExp("@" + bot.botInfo.username, "i").test(text);
  const toBot = msg.reply_to_message?.from?.id === bot.botInfo?.id;
  if (mentioned || toBot || QUESTION.test(text)) await cmAnswer(ctx, text.replace(new RegExp("@" + (bot.botInfo?.username || "_"), "ig"), "").trim());
});

bot.catch((e) => console.error("Erreur bot :", e.error?.message || e));
export const allowedUpdates = ["message", "edited_message", "chat_member", "my_chat_member", "callback_query"];
