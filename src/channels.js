const env = process.env;

export const CHANNELS = [
  {
    key: "group",
    name: "GNAKRY GROUP",
    target: env.CHANNEL_GROUP || "",
    aliases: ["gnakry group", "group"],
    sources: ["https://gnakry.africa/"]
  },
  {
    key: "pay",
    name: "GnakryPay",
    target: "@GnakryPay",
    aliases: ["gnakrypay"],
    sources: ["https://gnakrypay.com/"]
  },
  {
    key: "sms",
    name: "GNAKRYSMS",
    target: "@GnakrySMS",
    aliases: ["gnakrysms"],
    sources: ["https://gnakrysms.com/fr"]
  },
  {
    key: "card",
    name: "GNAKRYCARD",
    target: "@GnakryCard",
    aliases: ["gnakrycard"],
    sources: ["https://products.gnakry.africa/gnakrycard"]
  },
  {
    key: "talent",
    name: "GNAKRYTALENT",
    target: "@GnakryTalent",
    aliases: ["gnakrytalent"],
    sources: ["https://gnakrytalent.vercel.app/fr"]
  },
  {
    key: "watsshop",
    name: "WatsShop",
    target: "@WatsShop",
    aliases: ["watsshop"],
    sources: ["https://watshop.africa/"]
  },
  {
    key: "temoin",
    name: "Témoin",
    target: env.CHANNEL_TEMOIN || "",
    aliases: ["témoin", "temoin"],
    sources: ["https://temoin.africa/"]
  },
  {
    key: "dev",
    name: "GNAKRY DEV",
    target: "@GnakryDev",
    aliases: ["gnakry dev", "dev"],
    sources: ["https://gnakry.dev/"]
  }
].map((channel) => Object.freeze({
  ...channel,
  aliases: Object.freeze([channel.key, channel.name, ...channel.aliases, channel.target].filter(Boolean))
}));

const normalize = (value) => String(value || "").trim().replace(/^@/, "").toLocaleLowerCase("fr");

export function resolveChannel(value) {
  const key = normalize(value);
  return CHANNELS.find((channel) => channel.aliases.some((alias) => normalize(alias) === key)) || null;
}
