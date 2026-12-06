import { webhookCallback } from "grammy";
import { bot } from "../src/bot.js";
const handle = webhookCallback(bot, "https", { secretToken: process.env.WEBHOOK_SECRET });
export default async function (req, res) { return handle(req, res); }
