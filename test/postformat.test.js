import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPost, postOptions } from "../src/postformat.js";

test("bolds the opening sentence when it shares a paragraph with the body", () => {
  const formatted = formatPost(
    "Vous cherchez à simplifier votre expérience numérique ? 🔐 Avec GNAKRY GROUP, créez un seul compte et accédez à nos solutions. Elles sont conçues pour vous aider."
  );
  assert.ok(formatted.startsWith("<b>Vous cherchez à simplifier votre expérience numérique ?</b>\n\n──────────\n\n"));
  assert.ok(formatted.includes("🔐 Avec GNAKRY GROUP"));
});

test("adds a visible title separator and splits long body text into short paragraphs", () => {
  const formatted = formatPost(
    "Vous souhaitez vendre en ligne sans complexité ?\n\n🛍️ WatsShop vous permet de créer votre boutique et de vendre directement via WhatsApp et Mobile Money. Une solution pensée pour les commerçants qui veulent atteindre leurs clients où ils se trouvent. Gérez votre inventaire et recevez vos paiements. Découvrez les possibilités sur https://t.me/GnakrySupport"
  );
  assert.ok(formatted.startsWith("<b>Vous souhaitez vendre en ligne sans complexité ?</b>\n\n──────────\n\n"));
  assert.ok(formatted.includes("Mobile Money.\n\nUne solution pensée"));
  assert.ok(formatted.includes("où ils se trouvent.\n\nGérez votre inventaire"));
  assert.ok(!formatted.includes("Mobile Money. Une solution"));
  assert.ok(!formatted.includes("https://t.me/GnakrySupport"));
});

test("formats numbered steps and provides a no-preview support button", () => {
  const formatted = formatPost(
    "Découvrez une méthode simple pour commencer avec GNAKRY. Voici les étapes détaillées pour démarrer facilement avec votre compte et retrouver les informations essentielles dans votre espace personnel.\n\n1. Créez votre compte.\n2. Complétez les informations demandées.\n3. Consultez votre espace."
  );
  assert.ok(formatted.startsWith("<b>Découvrez une méthode simple pour commencer avec GNAKRY.</b>"));
  assert.ok(formatted.includes("1️⃣ Créez votre compte."));
  assert.ok(formatted.includes("2️⃣ Complétez les informations demandées."));
  assert.ok(formatted.includes("3️⃣ Consultez votre espace."));
  assert.equal(postOptions().link_preview_options.is_disabled, true);
  assert.equal(postOptions().reply_markup.inline_keyboard[0][0].url, "https://t.me/GnakrySupport");
});
