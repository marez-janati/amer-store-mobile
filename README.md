# AMER STORE — application mobile

Ajouter (ou mettre a jour) les produits du magasin depuis le téléphone.
Le téléphone envoie tout **directement au PC** de la caisse : aucun compte,
aucun stockage en ligne, aucune base de données distante.

## Ce que fait l'application

- **Associer** le téléphone en scannant le QR code affiché sur le PC.
- **Scanner un article** : le téléphone sert de lecteur code-barres de secours.
  Chaque code scanné part **dans le panier du PC**, comme avec le lecteur USB du
  magasin (`POST /m/api/scan`). Grand bouton vert, confirmation plein écran avec
  le nom et le prix, puis scan suivant.
- **Nouveau produit** : scan du code-barres, photo, désignation, prix, achat,
  quantité, seuil, catégorie, unité, note → « Enregistrer ».
- **File d'envoi** : si le PC est éteint ou le réseau coupé, le produit reste
  sur le téléphone et part automatiquement dès que le PC répond. Jamais de
  doublon (chaque envoi porte une clé d'idempotence).
- **Vérifier un prix** : le même scan, sans rien ajouter au panier.
- Gros boutons et grosses icônes : l'accueil ne propose que les deux actions
  utiles (une main, sans menu à dérouler).
- Installable sur l'écran d'accueil, ouvre en plein écran.

## Installation sur GitHub Pages

1. Créer un dépôt **public** (par exemple `amer-store-mobile`).
2. Y déposer le contenu de ce dossier (branche `main`, à la racine).
3. Dépôt → **Settings → Pages** → *Deploy from a branch* → `main`, dossier
   `/ (root)` → **Save**.
4. Ouvrir `https://<utilisateur>.github.io/amer-store-mobile/` sur le téléphone.

Aucune compilation, aucun `npm`, aucune action GitHub : ce sont des fichiers
statiques.

## Sur le PC

Paramètres → **Application mobile** : installer ngrok, démarrer le tunnel,
« Générer le QR », puis scanner ce QR avec le téléphone.

## Adresse du PC (plan ngrok gratuit)

Avec le plan gratuit, ngrok attribue une adresse aléatoire à chaque
démarrage de l'agent : si le PC redémarre, l'ancienne adresse ne répond plus.
L'application affiche alors « PC injoignable » et propose de **rescanner le QR**
(réglages → « Réassocier »). Les produits en attente restent sur le téléphone.
Un domaine fixe (adresse stable) demande un plan ngrok payant, ou un autre
tunnel (Cloudflare avec domaine, Tailscale).

## Sécurité

- Le PC n'expose qu'une API dédiée (`/m/api/*`), jamais l'interface de caisse.
- Chaque téléphone reçoit un jeton révocable, limité aux produits et au stock.
- Le code d'association ne dure que 2 minutes et ne sert qu'une fois.

## Structure

```
index.html            écran (coquille)
css/app.css           styles
js/app.js             écrans, formulaire, photo
js/api.js             appels au PC (Bearer, délais, erreurs)
js/db.js              IndexedDB : brouillons, catalogue, réglages
js/sync.js            file d'envoi et réessais
js/scan.js            lecture code-barres / QR à la caméra
sw.js                 service worker (ouverture hors ligne)
manifest.webmanifest  installation sur l'écran d'accueil
```
