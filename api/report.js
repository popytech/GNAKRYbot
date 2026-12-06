import { bot } from "../src/bot.js";
import { statsToday, durable } from "../src/store.js";
// Appelé chaque soir par la tâche planifiée Vercel (voir vercel.json) : envoie le bilan du jour à l'équipe.
export default async function (req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).send("Non autorisé");
  const chat = process.env.LOG_CHAT_ID;
  if (!chat) return res.status(200).send("LOG_CHAT_ID non défini : rapport non envoyé.");
  let text;
  if (!durable) text = "📊 Bilan du jour : le stockage durable n'est pas configuré (DATABASE_URL), donc les statistiques ne sont pas disponibles.";
  else {
    const rows = await statsToday();
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" });
    text = rows === null
      ? "📊 Bilan du jour : la base de données est indisponible, les statistiques n'ont pas pu être lues."
      : rows.length
        ? `📊 Bilan GNAKRY du ${date}\n` + rows.map(([k, n]) => `• ${k} : ${n}`).join("\n")
        : `📊 Bilan GNAKRY du ${date}\nAucune activité enregistrée aujourd'hui.`;
  }
  await bot.api.sendMessage(chat, text);
  res.status(200).send("Rapport envoyé.");
}
