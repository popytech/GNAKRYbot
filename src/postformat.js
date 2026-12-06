// Mise en page des publications de chaîne : titre en gras, étapes lisibles, lien d'échange sous forme de bouton
// (jamais d'URL dans le texte, donc aucun aperçu de groupe qui s'ouvre sous le message).
const SUPPORT_URL = "https://t.me/GnakrySupport";
const NUM = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣"];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function splitReadableParagraph(text) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (".!?".includes(text[i]) && /\s/.test(text[i + 1] || "")) {
      const sentence = text.slice(start, i + 1).trim();
      if (sentence) sentences.push(sentence);
      start = i + 1;
    }
  }
  const remainder = text.slice(start).trim();
  if (remainder) sentences.push(remainder);
  return sentences;
}

export function formatPost(text, { title } = {}) {
  let t = String(text || "").replace(/https?:\/\/t\.me\/GnakrySupport\/?/gi, "").replace(/[ \t]+\n/g, "\n").trim();
  // retire la phrase d'invitation devenue sans objet quand le lien a disparu (« …rejoignez notre espace : »)
  t = t.replace(/[^.!?\n]*(rejoignez|retrouvez|rejoindre)[^.!?\n]*:\s*$/i, "").trim();
  t = t.replace(/(^|\n)\s*(une question|des questions)\s*\?\s*$/i, "").trim();
  const blocks = t.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const out = [];
  let headline = String(title || "").trim();
  if (!headline && blocks.length && !/^\d{1,2}[.)]\s+/.test(blocks[0])) {
    if (blocks.length > 1 && blocks[0].length <= 140) {
      headline = blocks.shift();
    } else {
      const opening = blocks[0].match(/^([\s\S]{15,120}?[.!?])\s+([\s\S]+)$/);
      if (opening) {
        headline = opening[1].trim();
        blocks[0] = opening[2].trim();
      }
    }
  }
  if (headline) out.push(`<b>${esc(headline)}</b>`, "──────────");
  blocks.forEach((b) => {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    const isSteps = lines.length > 1 && lines.every((l) => /^\d{1,2}[.)]\s+/.test(l));
    if (isSteps) {
      out.push(lines.map((l) => { const m = l.match(/^(\d{1,2})[.)]\s+(.*)$/); const n = Number(m[1]); return `${NUM[n - 1] || n + "."} ${esc(m[2])}`; }).join("\n"));
    } else if (/^\d{1,2}[.)]\s+/.test(b) && lines.length === 1) {
      out.push(esc(b));
    } else {
      out.push(...splitReadableParagraph(lines.join(" ")).map(esc));
    }
  });
  return out.join("\n\n");
}

export const supportButton = () => ({ inline_keyboard: [[{ text: "💬 Poser une question à l'équipe", url: SUPPORT_URL }]] });
export const postOptions = () => ({ parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: supportButton() });
