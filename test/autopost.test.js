import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.BOT_TOKEN = "123456:test-token";
process.env.ANTHROPIC_API_KEY = "test-key-not-a-secret";
process.env.DATABASE_URL = "";
process.env.LOG_CHAT_ID = "-100999000";

const { CHANNELS } = await import("../src/channels.js");
const { generatePost } = await import("../src/ai.js");
const { approveDraft, checkChannelAccess, getScheduledKind, runScheduledPosts } = await import("../src/autopost.js");

let telegramCalls = [];
let posts = [];
let counters = [];
let nextId = 1;

function fakeStorage() {
  return {
    isAutopostPaused: async () => false,
    findPostForSlot: async (channel, slot) => posts.find((post) => post.channel === channel && post.slot === slot) || null,
    getRecentPosts: async (channel) => posts.filter((post) => post.channel === channel).slice(-30),
    createPost: async (data) => {
      const post = { ...data, id: String(nextId++), message_id: null };
      posts.push(post);
      return post;
    },
    updatePostStatus: async (id, status, messageId = null) => {
      const post = posts.find((item) => item.id === String(id));
      if (!post) return null;
      post.status = status;
      if (messageId !== null) post.message_id = messageId;
      return post;
    },
    claimDraft: async (id) => {
      const post = posts.find((item) => item.id === String(id) && item.status === "draft");
      if (!post) return null;
      post.status = "publishing";
      return post;
    },
    rejectStoredDraft: async (id) => {
      const post = posts.find((item) => item.id === String(id) && item.status === "draft");
      if (!post) return null;
      post.status = "rejected";
      return post;
    },
    setAutopostPaused: async () => {},
    inc: async (key) => counters.push(key)
  };
}

function fakeApi({ memberStatus = () => "administrator" } = {}) {
  telegramCalls = [];
  return {
    getMe: async () => ({ id: 700 }),
    getChatMember: async (target) => ({ status: memberStatus(target), can_post_messages: true }),
    sendMessage: async (target, text, options) => {
      telegramCalls.push({ method: "sendMessage", target, text, options });
      return { message_id: telegramCalls.length };
    },
    sendPoll: async (target, question, options) => {
      telegramCalls.push({ method: "sendPoll", target, question, options });
      return { message_id: telegramCalls.length };
    },
    deleteMessage: async (target, id) => telegramCalls.push({ method: "deleteMessage", target, id })
  };
}

function sampleText(opening) {
  const body = `${opening} Nous partageons une explication claire, sans supposer de fonctions qui ne figurent pas dans les sources. Vous pouvez nous dire quel aspect vous souhaitez mieux comprendre. L'équipe recueillera vos retours et pourra préparer une réponse adaptée à votre question. Ne communiquez jamais de mot de passe, de clé API, de code reçu par SMS ni de numéro de carte dans les commentaires. Pour échanger avec l'équipe, rejoignez notre espace : https://t.me/GnakrySupport`;
  return body;
}

beforeEach(() => {
  posts = [];
  counters = [];
  nextId = 1;
  telegramCalls = [];
});

test("le calendrier choisit les cinq publications aux créneaux les plus proches", () => {
  assert.equal(getScheduledKind(new Date("2026-12-07T08:00:00Z"), "matin"), "weekly_preview");
  assert.equal(getScheduledKind(new Date("2026-12-09T20:00:00Z"), "soir"), "tutorial");
  assert.equal(getScheduledKind(new Date("2026-12-11T08:00:00Z"), "matin"), "feature");
  assert.equal(getScheduledKind(new Date("2026-12-12T08:00:00Z"), "matin"), "community_question");
  assert.equal(getScheduledKind(new Date("2026-12-13T20:00:00Z"), "soir"), "weekly_recap");
  assert.equal(getScheduledKind(new Date("2026-12-08T08:00:00Z"), "matin"), null);
});

test("un sujet déjà traité est rejeté et une nouvelle proposition est demandée", async () => {
  const channel = CHANNELS.find((item) => item.key === "pay");
  const priorText = sampleText("Une ouverture déjà publiée.");
  let calls = 0;
  const post = await generatePost({
    channel,
    kind: "feature",
    recentPosts: [{ topic: "Sujet déjà traité", body: JSON.stringify({ text: priorText }) }]
  }, {
    readSite: async () => "La page officielle présente des informations publiques utiles. ".repeat(5),
    model: async () => {
      calls++;
      const duplicate = calls === 1;
      return JSON.stringify({
        topic: duplicate ? "Sujet déjà traité" : "Un autre angle",
        text: sampleText(duplicate ? "Une ouverture déjà publiée." : "Voici un nouvel angle pour découvrir le sujet."),
        poll: null
      });
    }
  });
  assert.equal(calls, 2);
  assert.equal(post.topic, "Un autre angle");
});

test("une source illisible ou des faits À CONFIRMER donnent une question sûre, sans chiffre inventé", async () => {
  const card = CHANNELS.find((item) => item.key === "card");
  let unreadableCalls = 0;
  const unreadable = await generatePost({ channel: card, kind: "tutorial" }, {
    readSite: async () => "Page indisponible (503).",
    model: async () => {
      unreadableCalls++;
      return JSON.stringify({
        topic: "Une nouveauté à découvrir",
        text: sampleText("Découvrez une nouvelle fonction lancée en 2025."),
        poll: null
      });
    }
  });
  assert.equal(unreadableCalls, 1);
  assert.equal(unreadable.kind, "community_question");
  assert.ok(unreadable.text.length >= 400 && unreadable.text.length <= 900);
  assert.doesNotMatch(unreadable.text, /\d|\[À CONFIRMER\]/);

  const cardAvailability = await generatePost({ channel: card, kind: "feature" }, {
    readSite: async () => "La page officielle présente le principe du service. ".repeat(5),
    model: async () => JSON.stringify({
      topic: "Disponibilité de GNAKRYCARD",
      text: sampleText("GNAKRYCARD sera bientôt disponible pour tous les membres."),
      poll: null
    })
  });
  assert.equal(cardAvailability.kind, "community_question");
  assert.doesNotMatch(cardAvailability.text, /bient[oô]t|disponible/i);

  const pay = CHANNELS.find((item) => item.key === "pay");
  const unconfirmed = await generatePost({ channel: pay, kind: "feature" }, {
    readSite: async () => `La page officielle décrit le service et ses usages publics. ${"Présentation générale et informations utiles. ".repeat(4)} Le tarif marchand est de 500 000 GNF. Suite informative.`,
    model: async () => JSON.stringify({
      topic: "Tarif marchand",
      text: `${sampleText("Découvrez le tarif marchand : 500 000 GNF.").replace("https://t.me/GnakrySupport", "[À CONFIRMER] https://t.me/GnakrySupport")}`,
      poll: null
    })
  });
  assert.equal(unconfirmed.kind, "community_question");
  assert.doesNotMatch(unconfirmed.text, /\d|\[À CONFIRMER\]/);
});

test("en mode brouillon, aucun envoi à la chaîne avant approbation", async () => {
  const api = fakeApi();
  const storage = fakeStorage();
  const channel = CHANNELS.find((item) => item.key === "pay");
  const result = await runScheduledPosts({
    api,
    slot: "matin",
    date: new Date("2026-12-07T08:00:00Z"),
    mode: "draft",
    channels: [channel],
    storage,
    generate: async () => ({ kind: "weekly_preview", topic: "Sujet inédit", text: sampleText("Cette semaine, découvrons un sujet utile."), poll: null })
  });
  assert.equal(result.results[0].status, "draft");
  assert.ok(telegramCalls.some((call) => call.method === "sendMessage" && call.target === process.env.LOG_CHAT_ID));
  assert.ok(!telegramCalls.some((call) => call.target === channel.target));

  const approved = await approveDraft(result.results[0].id, { api, storage });
  assert.equal(approved.status, "posted");
  assert.ok(telegramCalls.some((call) => call.method === "sendMessage" && call.target === channel.target));
});

test("un sondage est envoyé uniquement après approbation", async () => {
  const api = fakeApi();
  const storage = fakeStorage();
  const channel = CHANNELS.find((item) => item.key === "sms");
  const result = await runScheduledPosts({
    api,
    slot: "matin",
    date: new Date("2026-12-12T08:00:00Z"),
    mode: "draft",
    channels: [channel],
    storage,
    generate: async () => ({
      kind: "community_question",
      topic: "Les sujets à approfondir",
      text: sampleText("Nous aimerions connaître vos priorités pour les prochains contenus."),
      poll: { question: "Quel sujet vous intéresse ?", options: ["Explications", "Tutoriels", "Questions-réponses"] }
    })
  });
  assert.ok(!telegramCalls.some((call) => call.method === "sendPoll"));
  await approveDraft(result.results[0].id, { api, storage });
  assert.ok(telegramCalls.some((call) => call.method === "sendPoll" && call.target === channel.target));
});

test("une chaîne sans droits est signalée sans interrompre les autres", async () => {
  const api = fakeApi({ memberStatus: (target) => target === "@GnakryPay" ? "member" : "administrator" });
  const storage = fakeStorage();
  const channels = CHANNELS.filter((item) => ["pay", "sms"].includes(item.key));
  const result = await runScheduledPosts({
    api,
    slot: "matin",
    date: new Date("2026-12-07T08:00:00Z"),
    mode: "draft",
    channels,
    storage,
    generate: async ({ channel }) => ({ kind: "weekly_preview", topic: `Sujet ${channel.key}`, text: sampleText(`Un angle pour ${channel.name}.`), poll: null })
  });
  assert.deepEqual(result.results.map((item) => item.status), ["not_admin", "draft"]);
  assert.ok(telegramCalls.some((call) => call.method === "sendMessage" && call.target === process.env.LOG_CHAT_ID));
});

test("la vérification des chaînes distingue droits manquants et identifiant absent", async () => {
  const api = fakeApi({ memberStatus: (target) => target === "@GnakryPay" ? "member" : "administrator" });
  const channels = [
    CHANNELS.find((item) => item.key === "pay"),
    CHANNELS.find((item) => item.key === "sms"),
    { key: "missing", name: "Chaîne privée", target: "" }
  ];
  const result = await checkChannelAccess(api, channels);
  assert.deepEqual(result.map((item) => item.status), ["not_admin", "ready", "not_configured"]);
});

test("les routes planifiées refusent un secret absent ou incorrect", async () => {
  const cronModule = await import("../api/cron.js");
  const cron = cronModule.default;
  assert.equal(cronModule.slotFromRequest({ headers: { "x-vercel-cron-schedule": "0 8 * * *" } }), "matin");
  assert.equal(cronModule.slotFromRequest({ headers: { "x-vercel-cron-schedule": "0 20 * * *" } }), "soir");
  const originalSecret = process.env.CRON_SECRET;
  const response = () => ({
    code: 0,
    body: "",
    status(code) { this.code = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; }
  });
  try {
    delete process.env.CRON_SECRET;
    const missing = response();
    await cron({ method: "GET", headers: {}, url: "/api/cron?slot=matin" }, missing);
    assert.equal(missing.code, 503);

    process.env.CRON_SECRET = "test-cron-secret";
    const invalid = response();
    await cron({ method: "GET", headers: { authorization: "Bearer wrong" }, url: "/api/cron?slot=matin" }, invalid);
    assert.equal(invalid.code, 401);
  } finally {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  }
});
