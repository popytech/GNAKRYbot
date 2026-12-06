import { bot, allowedUpdates } from "./bot.js";
await bot.api.deleteWebhook();
console.log("GNAKRY ModBot démarré (polling).");
bot.start({ allowed_updates: allowedUpdates });
