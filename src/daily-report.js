import { getPostsForDay, statsToday, durable } from "./store.js";
import { CHANNELS } from "./channels.js";

function dayRange(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return {
    start: day.toISOString(),
    end: new Date(day.getTime() + 86400000).toISOString()
  };
}

export async function sendDailyReport(api, date = new Date()) {
  const chat = process.env.LOG_CHAT_ID;
  if (!chat) return { sent: false, reason: "LOG_CHAT_ID absent" };

  const { start, end } = dayRange(date);
  const dateLabel = date.toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" });
  let lines = [`📊 Bilan GNAKRY du ${dateLabel}`];

  if (!durable) {
    lines.push("Stockage durable absent : les statistiques et l'historique de publications ne sont pas disponibles.");
  } else {
    const stats = await statsToday();
    lines.push(stats === null
      ? "Statistiques indisponibles : la base de données n'a pas répondu."
      : stats.length
        ? stats.map(([key, count]) => `• ${key} : ${count}`).join("\n")
        : "Aucune activité enregistrée aujourd'hui.");
    try {
      const posts = await getPostsForDay(start, end);
      const published = posts.filter((post) => post.status === "posted");
      const rejected = posts.filter((post) => post.status === "rejected");
      lines.push(`Publications envoyées : ${published.length} · rejetées : ${rejected.length}`);
      for (const post of posts) {
        const channelName = CHANNELS.find((channel) => channel.key === post.channel)?.name || post.channel;
        lines.push(`• ${post.status === "posted" ? "Envoyée" : "Rejetée"} — ${channelName} : ${post.topic}`);
      }
    } catch (error) {
      console.error("Historique des publications indisponible pour le bilan :", error?.name || "erreur inconnue");
      lines.push("Publications envoyées/rejetées : historique temporairement indisponible.");
    }
  }

  let text = lines.join("\n");
  if (text.length > 3900) text = text.slice(0, 3870) + "\n… (bilan tronqué)";
  await api.sendMessage(chat, text);
  return { sent: true };
}
