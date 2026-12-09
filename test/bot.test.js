import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

process.env.BOT_TOKEN = "123456:test-token";
process.env.ANTHROPIC_API_KEY = "test-key-not-a-secret";
process.env.DATABASE_URL = "";
process.env.LOG_CHAT_ID = "-100999000";
process.env.BAN_ON_LINK = "true";
process.env.BAN_ON_SPAM = "true";

const telegramCalls = [];
const sentMessages = [];
const aiRequests = [];
let aiResponses = [];
let siteResponses = [];
let membershipStatus = "member";
let nextMessageId = 1000;
const originalFetch = globalThis.fetch;
const { bot, handleDraftAction } = await import("../src/bot.js");
const { lireSite } = await import("../src/ai.js");
const { addBanword, removeBanword } = await import("../src/store.js");

bot.botInfo = { id: 900000, is_bot: true, first_name: "GNAKRY ModBot", username: "GnakryModBot" };
bot.api.config.use(async (_previous, method, payload) => {
  telegramCalls.push({ method, payload });
  let result = true;
  if (method === "getMe") {
    result = { id: bot.botInfo.id, is_bot: true, first_name: "GNAKRY ModBot", username: "GnakryModBot" };
  } else if (method === "getChatMember") {
    result = {
      status: membershipStatus,
      can_restrict_members: payload.user_id === bot.botInfo?.id,
      can_delete_messages: payload.user_id === bot.botInfo?.id,
      user: { id: payload.user_id, is_bot: payload.user_id === bot.botInfo?.id, first_name: "Membre" }
    };
  } else if (method === "getChat") {
    result = { id: payload.chat_id, type: "supergroup", permissions: { can_send_messages: true } };
  } else if (method === "sendMessage") {
    result = {
      message_id: nextMessageId++,
      date: 1,
      chat: { id: payload.chat_id, type: "supergroup", title: "Groupe test" },
      text: payload.text,
      reply_markup: payload.reply_markup
    };
    sentMessages.push({ payload, result });
  }
  return { ok: true, result };
});

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === "https://api.anthropic.com/v1/messages") {
    aiRequests.push(JSON.parse(init.body));
    const content = aiResponses.shift();
    if (!content) throw new Error("Aucune réponse IA simulée.");
    return new Response(JSON.stringify({ content }), { status: 200 });
  }
  if (siteResponses.length) {
    const response = siteResponses.shift();
    return new Response(response.body || "", { status: response.status, headers: response.headers });
  }
  return originalFetch(input, init);
};

after(() => {
  globalThis.fetch = originalFetch;
});

beforeEach(() => {
  telegramCalls.length = 0;
  sentMessages.length = 0;
  aiRequests.length = 0;
  aiResponses = [];
  siteResponses = [];
  membershipStatus = "member";
});

function messageUpdate(updateId, text, { userId = updateId + 100, chatId = -100123000, entities = [] } = {}) {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: 1,
      chat: { id: chatId, type: "supergroup", title: "GNAKRY – Support test", username: "gnakry_test" },
      from: { id: userId, is_bot: false, first_name: "Membre" },
      text,
      entities
    }
  };
}

test("supprime un lien externe et conserve un domaine GNAKRY autorisé", async () => {
  await bot.handleUpdate(messageUpdate(1001, "Consultez https://example.com/a"));
  assert.ok(telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1001));
  const ban = telegramCalls.find(c => c.method === "banChatMember" && c.payload.user_id === 1101);
  assert.ok(ban, "l'auteur du lien interdit doit être banni");
  assert.equal(ban.payload.until_date, undefined, "aucune date de fin ne rend le bannissement permanent");

  telegramCalls.length = 0;
  await bot.handleUpdate(messageUpdate(1002, "Consultez https://gnakry.africa"));
  assert.ok(!telegramCalls.some(c => c.method === "deleteMessage"));
  assert.ok(!telegramCalls.some(c => c.method === "banChatMember"));
});

test("rejette un faux domaine qui ajoute un suffixe hostile", async () => {
  await bot.handleUpdate(messageUpdate(1003, "Consultez https://gnakry.africa.evil.com"));
  assert.ok(telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1003));
});

test("bannit immédiatement un message de fraude ou spam sans lien, sans bannir une question hors sujet", async () => {
  await bot.handleUpdate(messageUpdate(1020, "Gagnez 500000 francs garantis, contactez-moi en privé pour recevoir votre argent facile."));
  assert.ok(telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1020));
  assert.ok(telegramCalls.some(c => c.method === "banChatMember" && c.payload.user_id === 1120));

  telegramCalls.length = 0;
  await bot.handleUpdate(messageUpdate(1021, "Quelqu'un connaît une bonne école de langues ?"));
  assert.ok(!telegramCalls.some(c => c.method === "banChatMember"));
  assert.ok(!telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1021));
});

test("bannit immédiatement un terme de spam configuré par les administrateurs", async () => {
  const word = "spamtestgnakry";
  await addBanword(word);
  try {
    await bot.handleUpdate(messageUpdate(1023, `Message promotionnel ${word}`));
    assert.ok(telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1023));
    assert.ok(telegramCalls.some(c => c.method === "banChatMember" && c.payload.user_id === 1123));
  } finally {
    await removeBanword(word);
  }
});

test("supprime un numéro de carte mais conserve un code postal", async () => {
  await bot.handleUpdate(messageUpdate(1004, "Ma carte est 4111 1111 1111 1111"));
  assert.ok(telegramCalls.some(c => c.method === "deleteMessage" && c.payload.message_id === 1004));

  telegramCalls.length = 0;
  await bot.handleUpdate(messageUpdate(1005, "Mon code postal est 1000"));
  assert.ok(!telegramCalls.some(c => c.method === "deleteMessage"));
});

test("répond à une question produit via l'IA simulée", async () => {
  aiResponses.push([{ type: "text", text: "GnakryPay est une solution de paiement pour les entreprises." }]);
  await bot.handleUpdate(messageUpdate(1006, "Comment fonctionne GnakryPay ?"));
  assert.equal(aiRequests.length, 1);
  assert.ok(sentMessages.some(m => m.payload.text.includes("solution de paiement")));
});

test("transmet une question de paiement à l'équipe", async () => {
  aiResponses.push(
    [{ type: "tool_use", id: "tool-1", name: "transmettre_equipe", input: { raison: "Question sur un paiement" } }],
    [{ type: "text", text: "L'équipe va vérifier votre paiement et vous répondre ici." }]
  );
  await bot.handleUpdate(messageUpdate(1007, "Pourquoi mon paiement n'apparaît-il pas ?"));
  assert.ok(sentMessages.some(m => m.payload.text.includes("Demande n°") && m.payload.text.includes("Question sur un paiement")));
  assert.ok(sentMessages.some(m => m.payload.text.includes("va vérifier votre paiement")));
});

test("restreint les nouveaux membres, puis les libère après vérification", async () => {
  membershipStatus = "administrator";
  await bot.handleUpdate({
    update_id: 1014,
    message: {
      message_id: 1014,
      date: 1,
      chat: { id: -100128000, type: "supergroup", title: "Groupe test" },
      from: { id: 1, is_bot: false, first_name: "Admin" },
      new_chat_members: [{ id: 7000, is_bot: false, first_name: "Admin ajouté" }]
    }
  });
  assert.ok(!telegramCalls.some(c => c.method === "restrictChatMember" && c.payload.user_id === 7000));

  membershipStatus = "member";
  const member = { id: 7001, is_bot: false, first_name: "Nouveau" };
  await bot.handleUpdate({
    update_id: 1008,
    message: {
      message_id: 1008,
      date: 1,
      chat: { id: -100128000, type: "supergroup", title: "Groupe test" },
      from: { id: 1, is_bot: false, first_name: "Admin" },
      new_chat_members: [member]
    }
  });
  assert.ok(telegramCalls.some(c => c.method === "restrictChatMember" && c.payload.user_id === member.id && c.payload.permissions.can_send_messages === false));
  const welcome = sentMessages.find(m => m.payload.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data === `verif:${member.id}`);
  assert.ok(welcome);

  await bot.handleUpdate({
    update_id: 1009,
    callback_query: {
      id: "callback-1",
      from: member,
      message: { message_id: welcome.result.message_id, date: 1, chat: { id: -100128000, type: "supergroup" } },
      data: `verif:${member.id}`
    }
  });
  assert.ok(telegramCalls.some(c => c.method === "restrictChatMember" && c.payload.user_id === member.id && c.payload.permissions.can_send_messages === true));
});

test("/id est réservé aux administrateurs et renvoie l'identifiant du groupe", async () => {
  membershipStatus = "administrator";
  await bot.handleUpdate(messageUpdate(1010, "/id", {
    chatId: -100129000,
    entities: [{ offset: 0, length: 3, type: "bot_command" }]
  }));
  assert.ok(sentMessages.some(m => m.payload.text === "ID de ce groupe : -100129000."));

  membershipStatus = "member";
  sentMessages.length = 0;
  await bot.handleUpdate(messageUpdate(1011, "/id", {
    chatId: -100129001,
    entities: [{ offset: 0, length: 3, type: "bot_command" }]
  }));
  assert.ok(!sentMessages.some(m => m.payload.text.startsWith("ID de ce groupe")));
});

test("/modstatus confirme les droits Telegram effectifs du bot", async () => {
  membershipStatus = "administrator";
  await bot.handleUpdate(messageUpdate(1022, "/modstatus", {
    userId: 1,
    entities: [{ offset: 0, length: 10, type: "bot_command" }]
  }));
  const status = sentMessages.find(m => m.payload.text.includes("État de modération du bot"));
  assert.ok(status);
  assert.match(status.payload.text, /Droit de bannir : oui/);
  assert.match(status.payload.text, /Droit de supprimer les messages : oui/);
});

test("/regles répond dans un groupe", async () => {
  await bot.handleUpdate(messageUpdate(1015, "/regles", {
    entities: [{ offset: 0, length: 7, type: "bot_command" }]
  }));
  assert.ok(sentMessages.some(m => m.payload.text.includes("Règles de l'espace GNAKRY")));
});

test("/ban ne peut pas cibler le compte du bot", async () => {
  membershipStatus = "administrator";
  const update = messageUpdate(1016, "/ban", {
    entities: [{ offset: 0, length: 4, type: "bot_command" }]
  });
  update.message.reply_to_message = {
    message_id: 900,
    from: { id: bot.botInfo.id, is_bot: true, first_name: "GNAKRY ModBot" }
  };
  await bot.handleUpdate(update);
  assert.ok(!telegramCalls.some(c => c.method === "banChatMember"));
  assert.ok(sentMessages.some(m => m.payload.text === "Je ne peux pas me bannir moi-même."));
});

test("ne modère pas un administrateur et ne traite qu'une fois un update_id", async () => {
  membershipStatus = "administrator";
  await bot.handleUpdate(messageUpdate(1012, "Lien à vérifier https://example.com"));
  assert.ok(!telegramCalls.some(c => c.method === "deleteMessage"));

  telegramCalls.length = 0;
  membershipStatus = "member";
  const update = messageUpdate(1013, "Message ordinaire sans action");
  await Promise.all([bot.handleUpdate(update), bot.handleUpdate(update)]);
  assert.equal(telegramCalls.filter(c => c.method === "getChatMember").length, 1);
});

test("n'autorise pas les sous-domaines ni les redirections hors liste dans lire_site", async () => {
  assert.equal(await lireSite("https://evil.gnakry.africa"), "Domaine non autorisé.");
  siteResponses.push({ status: 302, headers: { location: "https://evil.example/" } });
  assert.equal(await lireSite("https://gnakry.africa"), "Redirection non autorisée.");
});

test("seuls les administrateurs du groupe d'équipe peuvent valider un brouillon", async () => {
  let published = false;
  let callbackAnswer;
  const ctx = {
    chat: { id: -100999000 },
    from: { id: 100 },
    msg: {},
    getChatMember: async () => ({ status: membershipStatus }),
    editMessageReplyMarkup: async () => true,
    answerCallbackQuery: async (answer) => { callbackAnswer = answer; }
  };
  membershipStatus = "member";
  await handleDraftAction(ctx, "publish", "1", { publish: async () => { published = true; return { status: "posted", channel: "pay" }; } });
  assert.equal(published, false);
  assert.equal(callbackAnswer.show_alert, true);

  membershipStatus = "administrator";
  await handleDraftAction(ctx, "publish", "1", { publish: async () => { published = true; return { status: "posted", channel: "pay" }; } });
  assert.equal(published, true);
});
