# Discothèque

Une appli pour cataloguer des vinyles. Elle fonctionne sur Mac et sur iPhone, se synchronise entre plusieurs personnes et n'a besoin ni de Claude ni de l'App Store.

- Pochettes, filtres par genre et par artiste, recherche « on l'a déjà ? » (artiste, album, titre ou code-barres).
- Ajout d'un disque par artiste et album, ou par code-barres (photo ou chiffres tapés). La fiche se remplit avec MusicBrainz : titres, année, label, pochette officielle.
- Tous les champs restent modifiables à la main.
- Menu ⋯ → « Remplacer mes photos par les pochettes officielles ».
- Fonctionne hors connexion avec la dernière liste enregistrée sur l'appareil.

Coût : 0 €. Ce dont vous avez besoin : un compte GitHub (hébergement) et un compte Supabase (synchronisation), tous deux gratuits.

---

## Essayer tout de suite (sans rien configurer)

Ouvrez le site une fois publié (étape 3) avec `config.js` laissé vide. L'appli démarre en **mode local** avec les 42 disques. Les modifications restent dans ce navigateur, sans synchronisation.

## 1. Créer la base de données (Supabase, 10 min)

1. Créez un compte sur https://supabase.com, puis **New project**. Choisissez un nom (« discotheque »), un mot de passe et la région Europe (Paris ou Francfort).
2. Ouvrez le fichier `supabase.sql` et **remplacez les deux adresses e-mail** (la vôtre et celle de votre fils). Seules ces adresses pourront lire et modifier la discothèque.
3. Dans Supabase : **SQL Editor → New query**, collez tout le contenu de `supabase.sql`, puis **Run**.
4. **Authentication → Users → Add user → Create new user** : créez un compte par personne (adresse e-mail + mot de passe, case « Auto confirm user » cochée). Aucun e-mail n'est envoyé : la connexion se fait par adresse + mot de passe.

## 2. Brancher l'appli sur la base

Dans Supabase : **Project Settings → API**. Copiez **Project URL** et la clé **publishable**, puis collez-les dans `config.js` :

```js
window.DISCO_CONFIG = {
  supabaseUrl: "https://xxxxxxxx.supabase.co",
  supabaseAnonKey: "eyJhbGciOi..."
};
```

La clé « anon » peut être publique : ce sont les règles de `supabase.sql` qui protègent les données.

## 3. Mettre le site en ligne (GitHub Pages, 5 min)

1. Créez un compte sur https://github.com, puis **New repository** (nom : `discotheque`, visibilité Public).
2. **Add file → Upload files** : glissez **tout le contenu** du dossier (fichiers et sous-dossiers, y compris `.github`), puis **Commit changes**.
   Si le dossier `.github` n'apparaît pas dans le Finder, faites `Cmd + Maj + .` pour afficher les fichiers cachés.
3. **Settings → Pages** : *Source* = « Deploy from a branch », *Branch* = `main`, dossier `/ (root)`, puis **Save**.
4. Une minute plus tard, le site est en ligne à l'adresse `https://VOTRE-NOM.github.io/discotheque/`. Mettez cette adresse dans Supabase (étape 1.5).

## 4. Première connexion et import des 42 disques

Ouvrez le site et connectez-vous avec votre adresse et votre mot de passe. La discothèque est vide : cliquez sur **« Importer les 42 disques de départ »**. Ensuite, menu ⋯ → **Remplacer mes photos par les pochettes officielles** si vous le souhaitez.

## 5. Installer l'appli

- **Mac** (Safari) : ouvrez le site, puis menu **Fichier → Ajouter au Dock**. L'appli a sa propre fenêtre et son icône.
- **iPhone** (Safari) : bouton **Partager**, puis **Sur l'écran d'accueil**.
- **Votre fils** : il fait la même chose sur ses appareils et se connecte avec son adresse et son mot de passe.

Pour autoriser une autre personne plus tard : Supabase → **Table Editor → members → Insert row** (son adresse), puis **Authentication → Users → Add user**. Mot de passe oublié : Supabase → Authentication → Users → la personne → « Reset password », ou supprimez-la et recréez-la.

---

## Bon à savoir

- **Pause du plan gratuit** : Supabase met en pause un projet gratuit qui reste une semaine sans activité. Le fichier `.github/workflows/keepalive.yml` interroge la base tous les 3 jours pour éviter cela, sans réglage à faire. Si le projet est quand même en pause, ouvrez le tableau de bord Supabase et cliquez sur **Resume project** : les données sont conservées.
- **Sauvegarde** : menu ⋯ → **Exporter une sauvegarde (JSON)**.
- **Modifier l'appli** : changez les fichiers sur GitHub (icône crayon). Le site se met à jour en une minute environ.
- **Sources des infos** : MusicBrainz (titres, années, labels) et Cover Art Archive (pochettes). Ces bases sont gratuites et collaboratives. Certaines éditions rares peuvent y manquer : dans ce cas, remplissez la fiche à la main.

## Contenu du dossier

| Fichier | Rôle |
|---|---|
| `index.html`, `styles.css`, `app.js` | l'appli |
| `config.js` | vos réglages Supabase |
| `seed.json`, `covers/` | les 42 disques de départ et vos photos |
| `supabase.sql` | création de la base (à lancer une fois) |
| `sw.js`, `manifest.webmanifest`, `icons/` | installation sur l'écran d'accueil et hors connexion |
| `vendor/` | bibliothèques Supabase et lecteur de code-barres (ZXing) |
| `.github/workflows/keepalive.yml` | garde la base éveillée |
