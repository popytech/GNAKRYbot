import { formatPost, postOptions } from "./postformat.js";
import { CHANNELS } from "./channels.js";
import { decodePostBody, generatePost } from "./ai.js";
import {
  claimDraft,
  createPost,
  findPostForSlot,
  getRecentPosts,
  inc,
  isAutopostPaused,
  rejectDraft as rejectStoredDraft,
  setAutopostPaused as setStoredAutopostPaused,
  updatePostStatus
} from "./store.js";

const STORAGE = {
  claimDraft,
  createPost,
  findPostForSlot,
  getRecentPosts,
  inc,
  isAutopostPaused,
  rejectStoredDraft,
  setAutopostPaused: setStoredAutopostPaused,
  updatePostStatus
};
const SCHEDULE = {
  0: { soir: "weekly_recap" },
  1: { matin: "weekly_preview" },
  3: { soir: "tutorial" },
  5: { matin: "feature" },
  6: { matin: "community_question" }
};

export function getScheduledKind(date, slot) {
  const day = date instanceof Date ? date.getUTCDay() : new Date(date).getUTCDay();
  return SCHEDULE[day]?.[slot] || null;
}

export function getAutopostMode(value = process.env.AUTOPOST_MODE) {
  return String(value || "").trim().toLowerCase() === "live" ? "live" : "draft";
}

function dayRange(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  return {
    start: day.toISOString(),
    end: new Date(day.getTime() + 86400000).toISOString()
  };
}

export async function channelCanPublish(api, target, botId) {
  const member = await api.getChatMember(target, botId);
  return (member.status === "creator" || member.status === "administrator") &&
    member.can_post_messages !== false;
}

export async function checkChannelAccess(api, channels = CHANNELS) {
  const botId = (await api.getMe()).id;
  return Promise.all(channels.map(async (channel) => {
    if (!channel.target) return { channel: channel.name, status: "not_configured" };
    try {
      return {
        channel: channel.name,
        status: await channelCanPublish(api, channel.target, botId) ? "ready" : "not_admin"
      };
    } catch (error) {
      console.error(`Vérification des droits impossible pour ${channel.name} :`, error?.name || "erreur inconnue");
      return { channel: channel.name, status: "access_check_failed" };
    }
  }));
}

export async function sendPublication(api, target, body) {
  const html = formatPost(body.text);
  if (!body.poll) {
    const sent = await api.sendMessage(target, html, postOptions());
    return sent.message_id;
  }
  const intro = await api.sendMessage(target, html, postOptions());
  try {
    const poll = await api.sendPoll(target, body.poll.question, body.poll.options);
    return poll.message_id;
  } catch (error) {
    await api.deleteMessage(target, intro.message_id).catch(() => {});
    throw error;
  }
}

function approvalText(channel, post, body) {
  const poll = body.poll
    ? `\n\nSondage : ${body.poll.question}\n${body.poll.options.map((option, index) => `${index + 1}. ${option}`).join("\n")}`
    : "";
  return `📝 Brouillon — ${channel.name}\nFormat : ${post.kind}\nSujet : ${post.topic}\n\n${body.text}${poll}`;
}

async function postDraft(api, post, channel, body) {
  const chat = process.env.LOG_CHAT_ID;
  if (!chat) throw new Error("LOG_CHAT_ID absent : impossible de demander une validation.");
  return api.sendMessage(chat, approvalText(channel, post, body), {
    reply_markup: {
      inline_keyboard: [[
        { text: "Publier", callback_data: `post:${post.id}` },
        { text: "Rejeter", callback_data: `reject:${post.id}` }
      ]]
    }
  });
}

async function postToChannel(api, post, channel, body, storage) {
  let published = false;
  try {
    const messageId = await sendPublication(api, channel.target, body);
    published = true;
    const updated = await storage.updatePostStatus(post.id, "posted", messageId);
    if (!updated) throw new Error("État de publication non enregistré.");
    await storage.inc("publications envoyées");
    return { channel: channel.name, status: "posted", topic: post.topic };
  } catch (error) {
    if (!published) await storage.updatePostStatus(post.id, "failed").catch(() => {});
    console.error(`Publication Telegram impossible pour ${channel.name} :`, error?.name || "erreur inconnue");
    return { channel: channel.name, status: published ? "sent_status_unknown" : "failed", topic: post.topic };
  }
}

export async function createPublication(channel, {
  api,
  slot = "manual",
  kind = "feature",
  mode = getAutopostMode(),
  storage = STORAGE,
  generate = generatePost,
  botId
}) {
  if (!channel?.target) return { channel: channel?.name || "inconnue", status: "not_configured" };
  if (mode === "draft" && !process.env.LOG_CHAT_ID) throw new Error("LOG_CHAT_ID est requis pour le mode brouillon.");
  const id = botId ?? (await api.getMe()).id;
  let canPublish;
  try { canPublish = await channelCanPublish(api, channel.target, id); }
  catch (error) {
    console.error(`Vérification des droits impossible pour ${channel.name} :`, error?.name || "erreur inconnue");
    return { channel: channel.name, status: "access_check_failed" };
  }
  if (!canPublish) {
    return { channel: channel.name, status: "not_admin" };
  }

  const recentPosts = await storage.getRecentPosts(channel.key, 30);
  const post = await generate({ channel, kind, recentPosts });
  const storedBody = JSON.stringify({ text: post.text, poll: post.poll || null });
  const status = mode === "live" ? "publishing" : "draft";
  const row = await storage.createPost({
    channel: channel.key,
    slot,
    kind: post.kind || kind,
    topic: post.topic,
    body: storedBody,
    status
  });
  const result = { channel: channel.name, status, topic: post.topic, id: row.id };

  if (mode === "draft") {
    try {
      await postDraft(api, row, channel, { text: post.text, poll: post.poll || null });
      return { ...result, status: "draft" };
    } catch (error) {
      await storage.updatePostStatus(row.id, "failed").catch(() => {});
      console.error(`Envoi du brouillon impossible pour ${channel.name} :`, error?.name || "erreur inconnue");
      return { ...result, status: "draft_delivery_failed" };
    }
  }
  return postToChannel(api, row, channel, { text: post.text, poll: post.poll || null }, storage);
}

export async function runScheduledPosts({
  api,
  slot,
  date = new Date(),
  mode = getAutopostMode(),
  channels = CHANNELS,
  storage = STORAGE,
  generate = generatePost
}) {
  const kind = getScheduledKind(date, slot);
  if (!kind) return { slot, scheduled: false, results: [] };
  if (await storage.isAutopostPaused()) return { slot, scheduled: true, paused: true, results: [] };
  if (mode === "draft" && !process.env.LOG_CHAT_ID) {
    return { slot, scheduled: true, error: "LOG_CHAT_ID est requis pour le mode brouillon.", results: [] };
  }
  const botId = (await api.getMe()).id;
  const { start, end } = dayRange(date);
  const results = await Promise.all(channels.map(async (channel) => {
    if (!channel.target) return { channel: channel.name, status: "not_configured" };
    try {
      const existing = await storage.findPostForSlot(channel.key, slot, start, end);
      if (existing) return { channel: channel.name, status: "already_processed", topic: existing.topic };
      return await createPublication(channel, { api, slot, kind, mode, storage, generate, botId });
    } catch (error) {
      console.error(`Préparation de publication impossible pour ${channel.name} :`, error?.name || "erreur inconnue");
      return { channel: channel.name, status: "failed" };
    }
  }));
  return { slot, scheduled: true, kind, results };
}

export async function approveDraft(id, { api, storage = STORAGE }) {
  const post = await storage.claimDraft(id);
  if (!post) return null;
  const channel = CHANNELS.find((item) => item.key === post.channel);
  if (!channel?.target) {
    await storage.updatePostStatus(post.id, "failed");
    throw new Error("La chaîne du brouillon n'est pas configurée.");
  }
  let canPublish;
  try {
    const botId = (await api.getMe()).id;
    canPublish = await channelCanPublish(api, channel.target, botId);
  } catch (error) {
    await storage.updatePostStatus(post.id, "draft");
    throw new Error("Vérification des droits de la chaîne impossible.");
  }
  if (!canPublish) {
    await storage.updatePostStatus(post.id, "draft");
    throw new Error("Le bot n'est pas administrateur de cette chaîne.");
  }
  return postToChannel(api, post, channel, decodePostBody(post.body), storage);
}

export async function rejectPublicationDraft(id, { storage = STORAGE } = {}) {
  const post = await storage.rejectStoredDraft(id);
  if (!post) return null;
  await storage.inc("publications rejetées");
  return post;
}

export async function setPublicationPause(paused, { storage = STORAGE } = {}) {
  return storage.setAutopostPaused(paused);
}
