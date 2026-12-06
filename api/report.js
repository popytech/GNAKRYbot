import { bot } from "../src/bot.js";
import { sendDailyReport } from "../src/daily-report.js";

export default async function (req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).send("CRON_SECRET manquant.");
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).send("Non autorisé.");
  try {
    const result = await sendDailyReport(bot.api);
    return res.status(200).send(result.sent ? "Rapport envoyé." : "LOG_CHAT_ID absent : rapport non envoyé.");
  } catch (error) {
    console.error("Envoi du bilan impossible :", error?.name || "erreur inconnue");
    return res.status(500).send("Le rapport n'a pas pu être envoyé.");
  }
}
