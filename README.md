# GNAKRY ModBot

Bot de modération des espaces d'échange GNAKRY (groupe + sujets).

## Ce qu'il fait
- Supprime les liens hors domaines autorisés (`ALLOWED_DOMAINS`), les transferts depuis d'autres canaux, le spam (mots-clés), le flood, les messages tout en majuscules.
- Interdit les liens aux nouveaux membres pendant 24 h.
- Supprime et signale tout numéro de carte (Luhn), clé API, mot de passe ou code OTP posté.
- Avertissements : 3 = silence 24 h, 5 = bannissement. Journal dans `LOG_CHAT_ID`.
- Les administrateurs ne sont jamais modérés. Commandes admin (en réponse à un message) : /warn /mute [h] /unmute /ban /unban /resetwarns. Tous : /regles.
- Dans un groupe, /id affiche son identifiant aux administrateurs uniquement.
- Dans le groupe d'équipe : `/post <chaîne>` prépare une publication, `/verifier_chaines` vérifie les droits de publication, `/pause` suspend les publications et `/reprendre` les relance. Les boutons Publier/Rejeter sont réservés aux admins.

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
- **Bienvenue + vérification** des nouveaux membres (bouton), **mots interdits** (`/banword`), **page d'accueil** (`public/index.html`).

## Publications automatiques
- `AUTOPOST_MODE` vaut `draft` par défaut. Les brouillons sont envoyés dans `LOG_CHAT_ID`; seuls les administrateurs de ce groupe peuvent les publier ou les rejeter. Passez à `live` uniquement après validation éditoriale.
- Vercel appelle `/api/cron?slot=matin` à 08:00 UTC et `/api/cron?slot=soir` à 20:00 UTC. Le créneau soir inclut le bilan quotidien. Les routes exigent `CRON_SECRET`.
- Calendrier UTC/Conakry : lundi matin (aperçu de la semaine), mercredi soir (tutoriel), vendredi matin (fonctionnalité), samedi matin (sondage), dimanche soir (récapitulatif). Vendredi, samedi et dimanche sont rapprochés du créneau quotidien le plus proche.
- Le bot doit être administrateur publiant dans chaque chaîne. Les chaînes sans identifiant public utilisent `CHANNEL_GROUP` et `CHANNEL_TEMOIN`. Configurez aussi `LOG_CHAT_ID`, `DATABASE_URL`, `ANTHROPIC_API_KEY` et `CRON_SECRET`.
- Les sujets récents sont consultés dans `modbot.posts`; les publications automatiques s'arrêtent si l'historique durable n'est pas disponible. Aucun nouveau schéma ni table n'est créé.

## Vérifications
`npm run check` valide la syntaxe et `npm test` exécute les scénarios Telegram/IA simulés.
