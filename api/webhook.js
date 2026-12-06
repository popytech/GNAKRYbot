import { webhookCallback } from "grammy";
import { bot } from "../src/bot.js";
const secret = process.env.WEBHOOK_SECRET || undefined;
const handle = webhookCallback(bot, "https", { secretToken: secret });
export default async function (req, res) { return handle(req, res); }
