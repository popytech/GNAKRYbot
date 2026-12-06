import { bot } from "../src/bot.js";
import { runScheduledPosts } from "../src/autopost.js";
import { sendDailyReport } from "../src/daily-report.js";

export function slotFromRequest(req) {
  if (req.query?.slot) return String(req.query.slot);
  const schedule = req.headers["x-vercel-cron-schedule"];
  if (schedule === "0 8 * * *") return "matin";
  if (schedule === "0 20 * * *") return "soir";
  try { return new URL(req.url, `https://${req.headers.host || "localhost"}`).searchParams.get("slot"); }
  catch { return null; }
}

async function notifyIssues(results) {
  const issues = results.filter((result) =>
    !["draft", "posted", "already_processed"].includes(result.status)
  );
  if (!issues.length) return;
  const chat = process.env.LOG_CHAT_ID;
  const details = issues.map((item) => `• ${item.channel} : ${item.status}`).join("\n");
  if (!chat) {
    console.error("Accès autopost à vérifier (LOG_CHAT_ID absent) :", details);
    return;
  }
  try { await bot.api.sendMessage(chat, `⚠️ Publications à vérifier\n${details}`); }
  catch (error) {
    console.error("Rapport d'accès aux chaînes impossible :", error?.name || "erreur inconnue");
  }
}

export default async function (req, res) {
  if (req.method !== "GET") return res.status(405).send("Méthode non autorisée.");
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).send("CRON_SECRET manquant.");
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).send("Non autorisé.");

  const slot = slotFromRequest(req);
  if (!["matin", "soir"].includes(slot)) return res.status(400).send("Créneau invalide.");
  try {
    const result = await runScheduledPosts({ api: bot.api, slot });
    await notifyIssues(result.error
      ? [{ channel: "Configuration", status: result.error }]
      : result.results);
    if (slot === "soir") result.dailyReport = await sendDailyReport(bot.api);
    return res.status(200).json(result);
  } catch (error) {
    console.error("Tâche de publication échouée :", error?.name || "erreur inconnue");
    await notifyIssues([{ channel: "Tâche planifiée", status: "failed" }]);
    if (slot === "soir") {
      try { await sendDailyReport(bot.api); }
      catch (reportError) {
        console.error("Bilan du soir indisponible après erreur de planification :", reportError?.name || "erreur inconnue");
      }
    }
    return res.status(500).send("La tâche planifiée a échoué.");
  }
}
