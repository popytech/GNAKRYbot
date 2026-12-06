import { formatPost, postOptions } from "./postformat.js";
import { InlineKeyboard } from "grammy";
import { PRODUCTS, SUPPORT_GROUP, productKeyFromText } from "./products.js";
import { createTicket, setTicketStatus, answerTicketByMessage, dueTickets, touchReminder, inc, rateHit } from "./store.js";

const LOG = () => process.env.LOG_CHAT_ID;
const who = (u) => (u?.username ? "@" + u.username : u?.first_name || "membre");
const later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); };

// ---------------------------------------------------------------- 1. Suivi des demandes
export async function openTicket(bot, ctx, question, reason) {
  const chat = LOG();
  if (!chat || !ctx.from || !ctx.msg) return null;
  const c = ctx.chat;
  const id = await createTicket({
    chat_id: c.id, thread_id: ctx.msg.message_thread_id, message_id: ctx.msg.message_id,
    user_id: ctx.from.id, user_name: who(ctx.from), question: question.slice(0, 800), reason
  });
  const link = c.type !== "private" && c.username ? `https://t.me/${c.username}/${ctx.msg.message_thread_id ? ctx.msg.message_thread_id + "/" : ""}${ctx.msg.message_id}` : "";
  const text = `📨 Demande n°${id} à traiter\nDe : ${who(ctx.from)}${c.type === "private" ? " (message privé)" : ` dans ${c.title || "le groupe"}`}\nMotif : ${reason || "question sans réponse certaine"}\nMessage : ${question.slice(0, 500)}${link ? "\nLien : " + link : ""}\n\nRépondez directement au message du client dans le groupe : la demande sera marquée comme traitée.`;
  const kb = new InlineKeyboard().text("🙋 Je prends", `tkt:take:${id}`).text("✅ Résolu", `tkt:done:${id}`);
  try { await bot.api.sendMessage(chat, text, { reply_markup: kb }); }
  catch (error) {
    console.error("Ticket non transmis :", error?.name || "erreur");
    return null;
  }
  await inc("demandes transmises à l'équipe");
  return id;
}

// Un administrateur répond au message d'un client : la demande est marquée traitée.
export async function markAnsweredByAdminReply(ctx) {
  const r = ctx.msg?.reply_to_message;
  if (!r || !ctx.from) return;
  const id = await answerTicketByMessage(ctx.chat.id, r.message_id, who(ctx.from));
  if (id) await inc("demandes traitées");
}

// Relance l'équipe (sans tâche planifiée : déclenchée par l'activité du bot, au plus toutes les 20 min)
export function reminderMiddleware(bot) {
  return async (ctx, next) => {
    await next();
    try {
      if (!LOG() || !(await rateHit("ticket-reminders", 1200, 1))) return;
      const due = await dueTickets(3, 3);
      for (const t of due) {
        const h = Math.max(1, Math.round((Date.now() - new Date(t.created_at).getTime()) / 3600000));
        await bot.api.sendMessage(LOG(), `⏰ Relance : la demande n°${t.id} de ${t.user_name || "un membre"} attend depuis ${h} h.\n« ${String(t.question).slice(0, 200)} »`,
          { reply_markup: new InlineKeyboard().text("🙋 Je prends", `tkt:take:${t.id}`).text("✅ Résolu", `tkt:done:${t.id}`) });
        await touchReminder(t.id);
        await inc("relances de l'équipe");
      }
    } catch (e) { console.error("Relances impossibles :", e?.name || "erreur"); }
  };
}

// ---------------------------------------------------------------- 4. Avis après réponse
export const feedbackKeyboard = (userId) => new InlineKeyboard().text("👍 Utile", `fb:up:${userId}`).text("👎 Pas utile", `fb:down:${userId}`);

// ---------------------------------------------------------------- 3. Accueil par produit
export async function askInterest(bot, ctx) {
  const kb = new InlineKeyboard();
  const keys = ["pay", "sms", "card", "talent", "shop", "temoin", "dev"];
  keys.forEach((k, i) => { kb.text(PRODUCTS[k].name, `prod:${k}:${ctx.from.id}`); if (i % 2 === 1) kb.row(); });
  const m = await bot.api.sendMessage(ctx.chat.id, `Merci ${who(ctx.from)} ! Quel produit vous intéresse ? Touchez son nom pour recevoir les bons liens.`, { reply_markup: kb }).catch(() => null);
  if (m) later(() => bot.api.deleteMessage(ctx.chat.id, m.message_id).catch(() => {}), 120000);
}
export function productCard(key) {
  const p = PRODUCTS[key]; if (!p) return "";
  const lines = [`${p.name} : ${p.about}`];
  if (p.site) lines.push(`Site : ${p.site}`);
  if (p.channel) lines.push(`Annonces : t.me/${p.channel.replace(/^@/, "")}`);
  lines.push("Posez votre question dans le sujet de ce produit : l'équipe répond chaque jour de 10h à minuit.");
  return lines.join("\n\n");
}

// ---------------------------------------------------------------- Enregistrement
export function registerFeatures(bot, { isAdmin }) {
  bot.use(reminderMiddleware(bot));

  // Suivi des demandes
  bot.callbackQuery(/^tkt:(take|done):(\d+)$/, async (ctx) => {
    if (String(ctx.chat?.id) !== String(LOG()) && !(await isAdmin(ctx))) return ctx.answerCallbackQuery({ text: "Réservé à l'équipe.", show_alert: true });
    const [, action, id] = ctx.match;
    const ok = await setTicketStatus(Number(id), action === "take" ? "taken" : "resolved", who(ctx.from));
    await ctx.answerCallbackQuery({ text: ok ? "C'est noté." : "Demande introuvable." });
    if (ok) {
      const base = (ctx.callbackQuery.message?.text || "").split("\n\nRépondez")[0];
      const status = action === "take" ? `🙋 Pris en charge par ${who(ctx.from)}` : `✅ Résolu par ${who(ctx.from)}`;
      const kb = action === "take" ? new InlineKeyboard().text("✅ Résolu", `tkt:done:${id}`) : undefined;
      await ctx.editMessageText(`${base}\n\n${status}`, kb ? { reply_markup: kb } : undefined).catch(() => {});
      if (action === "done") await inc("demandes traitées");
    }
  });

  // Avis sur une réponse
  bot.callbackQuery(/^fb:(up|down):(\d+)$/, async (ctx) => {
    const [, vote, uid] = ctx.match;
    if (String(ctx.from.id) !== uid) return ctx.answerCallbackQuery({ text: "Seul l'auteur de la question peut donner son avis." });
    await ctx.answerCallbackQuery({ text: vote === "up" ? "Merci pour votre retour !" : "Merci, l'équipe va regarder votre demande." });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await inc(vote === "up" ? "avis : utile" : "avis : pas utile");
    if (vote === "down" && LOG()) {
      const q = ctx.callbackQuery.message?.reply_to_message?.text || "(question non disponible)";
      const a = ctx.callbackQuery.message?.text || "";
      await bot.api.sendMessage(LOG(), `👎 Réponse jugée peu utile par ${who(ctx.from)}\nQuestion : ${q.slice(0, 400)}\nRéponse du bot : ${a.slice(0, 400)}\n\nÀ améliorer dans la base de connaissances (src/kb.js) ou à traiter par l'équipe.`).catch(() => {});
    }
  });

  // Accueil personnalisé
  bot.callbackQuery(/^prod:([a-z]+):(\d+)$/, async (ctx) => {
    const [, key, uid] = ctx.match;
    if (String(ctx.from.id) !== uid) return ctx.answerCallbackQuery({ text: "Ce choix est réservé au nouveau membre." });
    await ctx.answerCallbackQuery();
    await inc("choix de produit à l'accueil : " + (PRODUCTS[key]?.name || key));
    await ctx.editMessageText(productCard(key), { link_preview_options: { is_disabled: true } }).catch(() => {});
    later(() => ctx.deleteMessage().catch(() => {}), 120000);
  });

  // 5. Annonces de lancement : /annonce <produit> <texte> → aperçu → confirmation
  const teamOnly = async (ctx) => String(ctx.chat?.id) === String(LOG()) || (await isAdmin(ctx));
  bot.command("annonce", async (ctx) => {
    if (!(await teamOnly(ctx))) return;
    const arg = String(ctx.match || "").trim();
    const key = productKeyFromText(arg + " ");
    if (!key) return ctx.reply(`Usage : /annonce <produit> <texte>\nProduits : ${Object.keys(PRODUCTS).join(", ")}\nExemple : /annonce card GNAKRYCARD est disponible !`);
    const text = arg.slice(arg.toLowerCase().startsWith(key) ? key.length : PRODUCTS[key].name.length).trim();
    if (text.length < 10) return ctx.reply("Le texte de l'annonce est trop court (10 caractères minimum).");
    const p = PRODUCTS[key];
    if (!p.channel) return ctx.reply(`Aucune chaîne n'est configurée pour ${p.name} (variable CHANNEL_${key === "temoin" ? "TEMOIN" : "GROUP"}).`);
    await ctx.reply(`Aperçu de l'annonce [${key}]\n\n📣 ${p.name}\n${text}`, {
      reply_markup: new InlineKeyboard().text("✅ Diffuser", "ann:ok").text("❌ Annuler", "ann:no")
    });
  });
  bot.callbackQuery(/^ann:(ok|no)$/, async (ctx) => {
    if (!(await teamOnly(ctx))) return ctx.answerCallbackQuery({ text: "Réservé à l'équipe.", show_alert: true });
    if (ctx.match[1] === "no") { await ctx.answerCallbackQuery({ text: "Annulé." }); return ctx.editMessageText("Annonce annulée.").catch(() => {}); }
    const msg = ctx.callbackQuery.message?.text || "";
    const m = msg.match(/^Aperçu de l'annonce \[([a-z]+)\]\n\n📣 (.+?)\n([\s\S]+)$/);
    const p = m && PRODUCTS[m[1]];
    if (!p || !p.channel) return ctx.answerCallbackQuery({ text: "Aperçu illisible, recommencez.", show_alert: true });
    const body = m[3].trim();
    const post = formatPost(`${p.name}\n\n${body}`) + (p.site ? `\n\n🔗 ${p.site}` : "");
    const done = [];
    try { await ctx.api.sendMessage(p.channel, post, postOptions()); done.push("chaîne " + p.channel); } catch (e) { done.push("chaîne : échec (le bot est-il administrateur ?)"); }
    try { await ctx.api.sendMessage(SUPPORT_GROUP, `📣 Nouveauté ${p.name}\n\n${body}${p.channel ? "\n\nDétails : t.me/" + p.channel.replace(/^@/, "") : ""}`, { link_preview_options: { is_disabled: true } }); done.push("groupe d'échange"); } catch (e) { done.push("groupe : échec"); }
    await inc("annonces diffusées");
    await ctx.answerCallbackQuery({ text: "Diffusion terminée." });
    await ctx.editMessageText(`Annonce diffusée : ${done.join(" ; ")}.`).catch(() => {});
  });
}
