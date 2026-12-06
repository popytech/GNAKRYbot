import { allowedUpdates } from "../src/bot.js";
// Ouvrir une fois https://<domaine>/api/setup pour enregistrer le webhook auprès de Telegram.
export default async function (req, res) {
  const token = process.env.BOT_TOKEN;
  if (!token) return res.status(500).send("BOT_TOKEN manquant dans les variables Vercel.");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const body = { url: `https://${host}/api/webhook`, allowed_updates: allowedUpdates, drop_pending_updates: true };
  if (process.env.WEBHOOK_SECRET) body.secret_token = process.env.WEBHOOK_SECRET;
  const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  res.status(200).send(j.ok ? `Webhook enregistré : ${body.url}` : `Erreur Telegram : ${j.description}`);
}
