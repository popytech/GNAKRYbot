// Fiches produits PUBLIQUES (aucune information interne). Servent à l'accueil personnalisé et aux annonces.
export const PRODUCTS = {
  pay:    { name: "GnakryPay",    channel: "@GnakryPay",    site: "https://gnakrypay.com",   about: "la passerelle de paiement pour les entreprises et marchands, avec le Mobile Money en Guinée." },
  sms:    { name: "GNAKRYSMS",    channel: "@GnakrySMS",    site: "https://gnakrysms.com",   about: "la plateforme d'envoi de SMS en masse pour les entreprises." },
  card:   { name: "GNAKRYCARD",   channel: "@GnakryCard",   site: "",                        about: "les cartes virtuelles rechargeables via GnakryPay. Le lancement est en préparation : suivez la chaîne pour les annonces." },
  talent: { name: "GNAKRYTALENT", channel: "@GnakryTalent", site: "https://gnakrytalent.vercel.app/fr", about: "la plateforme de recrutement sur recommandations : des candidats présélectionnés pour vos offres." },
  shop:   { name: "WatsShop",     channel: "@WatsShop",     site: "https://watshop.africa",  about: "la plateforme e-commerce africaine intégrée à WhatsApp, pour vendre en ligne." },
  temoin: { name: "Témoin",       channel: process.env.CHANNEL_TEMOIN || "", site: "https://temoin.africa", about: "un produit de l'écosystème GNAKRY, en ligne sur temoin.africa." },
  dev:    { name: "GNAKRY DEV",   channel: "@GnakryDev",    site: "https://gnakry.dev",      about: "le studio de développement de l'écosystème GNAKRY : sites et applications sur mesure." },
  group:  { name: "GNAKRY GROUP", channel: process.env.CHANNEL_GROUP || "", site: "https://gnakry.africa", about: "l'écosystème de produits technologiques africains GNAKRY." }
};
export const SUPPORT_GROUP = process.env.SUPPORT_CHAT_ID || "@GnakrySupport";
export const productKeyFromText = (t) => {
  const x = String(t || "").toLowerCase().replace(/[^a-z0-9 ]/g, "");
  return Object.entries(PRODUCTS).find(([k, p]) => x.startsWith(k + " ") || x.startsWith(p.name.toLowerCase().replace(/[^a-z0-9 ]/g, "") + " ") || x === k)?.[0];
};
