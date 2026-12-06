# GNAKRY ModBot

Bot de modération des espaces d'échange GNAKRY (groupe + sujets).

## Ce qu'il fait
- Supprime les liens hors domaines autorisés (`ALLOWED_DOMAINS`), les transferts depuis d'autres canaux, le spam (mots-clés), le flood, les messages tout en majuscules.
- Interdit les liens aux nouveaux membres pendant 24 h.
- Supprime et signale tout numéro de carte (Luhn), clé API, mot de passe ou code OTP posté.
- Avertissements : 3 = silence 24 h, 5 = bannissement. Journal dans `LOG_CHAT_ID`.
- Les administrateurs ne sont jamais modérés. Commandes admin (en réponse à un message) : /warn /mute [h] /unmute /ban /unban /resetwarns. Tous : /regles.
- Dans un groupe, /id affiche son identifiant aux administrateurs uniquement.

## Mise en route
1. @BotFather → /newbot → récupérer le token (secret).
2. @BotFather → /setprivacy → Disable (pour lire tous les messages du groupe).
3. Ajouter le bot au groupe comme administrateur : supprimer des messages, restreindre/bannir des membres.
4. `cp .env.example .env`, renseigner BOT_TOKEN, puis `npm install && npm start` (polling), ou déployer sur Vercel (webhook `/api/webhook`, variables BOT_TOKEN et WEBHOOK_SECRET, puis `setWebhook` avec `secret_token`).

## Stockage durable (recommandé sur Vercel)
Les tables `modbot.warns`, `modbot.members` et `modbot.flood` existent dans Supabase. Renseignez `DATABASE_URL` (Supabase → Connect → Transaction pooler) pour que sanctions, arrivées et anti-flood survivent entre deux appels. Sans cette variable, le bot garde ces données en mémoire (peu fiable sur Vercel).

Après création du groupe de l'équipe, un administrateur peut y lancer `/id` pour obtenir l'identifiant à configurer comme `LOG_CHAT_ID`. Les secrets restent uniquement dans les variables d'environnement, jamais dans Git.

## Fonctions CM
- **Réponses par produit** : `src/kb.js` (base de connaissances publique, à compléter) + lecture des sites officiels. Nécessite `ANTHROPIC_API_KEY`. Si le bot n'est pas sûr, il transmet à l'équipe (`LOG_CHAT_ID`).
- **Bienvenue + vérification** des nouveaux membres (bouton), **mots interdits** (`/banword`), **bilan quotidien** (`/api/report`, 23h55 UTC), **page d'accueil** (`public/index.html`).

## Vérifications
`npm run check` valide la syntaxe et `npm test` exécute les scénarios Telegram/IA simulés.
