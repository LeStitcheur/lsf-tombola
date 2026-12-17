# LSF Tombola

Site d'organisation de tombolas : lots, participants et tirage au sort en direct, sur un lien valable 24 h au maximum.

## Développer

Node.js 24 suffit, il n'y a aucune dépendance à installer.

```powershell
npm start
```

Le site est alors sur http://localhost:4173. Les tombolas créées en local sont gardées en mémoire et disparaissent à l'arrêt.

## Première mise en ligne

À faire une seule fois, sur [vercel.com](https://vercel.com) :

1. **Add New > Project**, puis importer le dépôt GitHub `lsf-tombola`. Ne changer aucun réglage : `vercel.json` s'en charge.
2. Dans le projet, onglet **Storage**, créer une base **Upstash Redis** (région Paris ou Francfort) et la connecter au projet.
3. Relancer un déploiement (`npm run deploy`, ou **Redeploy** dans Vercel) pour que le site reçoive les accès à la base.

## Déployer

```powershell
npm run deploy -- "Description du changement"
```

La commande enchaîne :

1. les tests, en arrêtant tout au premier échec ;
2. le commit des modifications en cours (le message est facultatif) ;
3. l'envoi sur GitHub, qui déclenche Vercel ;
4. le suivi de la mise en ligne jusqu'au succès ou à l'erreur (avec l'outil `gh` connecté).

Vercel relance les tests de son côté : une version qui échoue ne remplace jamais le site en ligne.

## Organisation

| Dossier | Rôle |
|---|---|
| `public/` | Pages, styles et code du navigateur |
| `api/` | Fonction Vercel qui reçoit toutes les requêtes |
| `lib/` | Règles des tombolas et stockage (Redis en ligne, mémoire en local) |
| `scripts/` | Serveur local et commande de déploiement |

## Règles

- Toute personne qui ouvre la page d'accueil peut créer une tombola, dans la limite de 20 par heure et par adresse IP.
- Le lien public est en lecture seule. Le lien d'organisateur contient la clé de gestion : il ne faut pas le partager.
- À l'expiration, la tombola, ses participants et ses résultats sont effacés.
- Le serveur tire un ticket au hasard parmi tous ceux en jeu, puis retire le gagnant des tirages suivants.
- Une personne inscrite deux fois (même prénom et même nom) voit ses tickets s'additionner, dans la limite fixée.
