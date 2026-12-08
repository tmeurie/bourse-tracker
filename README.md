# 📈 Bourse Tracker

[![CI](https://github.com/tmeurie/bourse-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/tmeurie/bourse-tracker/actions/workflows/ci.yml)

Outil en ligne de commande en **Python** qui récupère les cours de bourse (actions, indices, crypto) via Yahoo Finance, calcule des indicateurs financiers et génère un **rapport Excel** prêt à l'emploi.

## Aperçu du rapport

**Feuille de synthèse** : comparaison des actifs, performance colorée selon le signe.

![Feuille de synthèse](docs/synthese.png)

**Feuille par actif** : cours de clôture et moyennes mobiles 20 / 50 jours.

![Graphique AAPL](docs/graphique.png)

## Fonctionnalités

- Récupération de l'historique de plusieurs actifs en une commande (`AAPL`, `MC.PA`, `BTC-USD`…)
- **Application web locale** : liste de suivi, fiche par actif, outil de comparaison, catalogue, export Excel
- **Catalogue de 58 actifs** : actions US et Europe, semi-conducteurs et IA (Nvidia, AMD, TSMC, Broadcom…), indices, matières premières, cryptomonnaies, devises
- **8 sources de données** (Yahoo Finance, Coinbase, Kraken, Bitstamp, FRED, Twelve Data, Alpha Vantage, CSV) avec repli automatique
- **Croisement des sources** : le même actif est demandé à plusieurs fournisseurs, le cours retenu est la médiane, les écarts sont mesurés
- Calcul d'indicateurs :
  - rendement journalier
  - moyennes mobiles 20 et 50 jours
  - performance sur la période
  - volatilité annualisée
  - drawdown maximal (plus forte baisse depuis un sommet)
  - signal de tendance (croisement MM20 / MM50)
- Rapport Excel généré automatiquement :
  - une feuille **Synthèse** comparant tous les actifs (mise en forme conditionnelle vert/rouge)
  - une feuille par actif avec les données et un **graphique** cours + moyennes mobiles
- Export optionnel vers **Google Sheets** (API Google, compte de service)
- Gestion des erreurs : un ticker invalide est signalé sans bloquer les autres
- Tests unitaires (pytest), intégration continue (GitHub Actions) et image **Docker**

## Installation

```bash
git clone https://github.com/tmeurie/bourse-tracker.git
cd bourse-tracker
python -m venv .venv
# Windows : .venv\Scripts\activate   |   Linux/Mac : source .venv/bin/activate
pip install -r requirements.txt
```

## Application de bureau (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\installer-bureau.ps1
```

Crée l'icône et les raccourcis **Bureau** et **menu Démarrer**. Un double-clic ouvre Bourse Tracker dans sa propre fenêtre (mode application d'Edge : ni barre d'adresse ni onglets), sans console ; fermer la fenêtre arrête le serveur local. Les données (listes, portefeuille, alertes) restent sur le PC, et le journal est dans `%LOCALAPPDATA%\BourseTracker`. Pour retirer les raccourcis : même commande avec `-Desinstaller`. Lancement manuel : `pythonw -m bourse_tracker.desktop` (option `--page /actif/NVDA` pour ouvrir directement une page).

## Application web

```bash
python -m bourse_tracker.app
```

L'application s'ouvre dans le navigateur sur http://127.0.0.1:8000 (serveur local, bibliothèque standard Python uniquement).

- **Liste de suivi** (8 actifs, mémorisée dans le navigateur) : recherche par nom ou symbole (« pétrole », « Apple », « BTC »), ajout depuis le catalogue ou par symbole Yahoo libre.
- **Vue d'ensemble** : performance comparée en base 100 et tableau d'indicateurs triable.
- **Fiche actif** : cours, moyennes mobiles 20 / 50 jours, indicateurs et **fiabilité des données** (écart de chaque source avec la médiane).
- **Comparer** (2 à 4 actifs) : verdict en une phrase, base 100 sur les séances communes, indicateurs côte à côte avec la meilleure valeur signalée, écart de performance avec une référence, matrice de corrélation des rendements.
- **Catalogue** : les 58 actifs par catégorie, avec les sources capables de fournir chacun.
- Période de 1 mois à l'historique complet, choix des sources, croisement activable, **export Excel** en un clic.
- **Graphique avancé** (fiche actif) : chandeliers japonais ou ligne, volumes, moyennes mobiles 20 / 50, bandes de Bollinger, RSI 14 et MACD (12, 26, 9) dans des panneaux synchronisés, réticule et infobulle OHLC.
- **Variation du jour** dans la liste de suivi et le tableau, **fourchette sur 52 semaines** sur la fiche actif.
- **Carte des performances** : une case par actif, colorée selon la variation du jour ou de la période.
- **Portefeuille** : positions (quantité, prix de revient), valeur, plus ou moins-value latente par devise et répartition.
- **Alertes de cours** : seuil au-dessus ou en dessous, vérifié à chaque actualisation, bandeau quand il est franchi.
- **Actualisation automatique** chaque minute, raccourci `/` pour chercher, **export CSV** de l'historique (OHLCV).
- **Outils de dessin** sur le graphique (ligne horizontale, tendance, retracements de Fibonacci), **mode présentation** en plein écran.
- **Signaux techniques** (croisements MM20/MM50, sorties de Bollinger) marqués sur le graphique.
- **Backtest** de 3 stratégies contre l'achat-conservation, avec courbe de capital.
- **Comparaison à un indice** (bêta, corrélation, surperformance) et **saisonnalité** mois par mois sur 5 ans.
- **Agenda et actualités** (résultats, dividendes, articles) et **fiabilité des sources dans le temps**.
- **Portefeuille par transactions** (achat, vente, dividende), prix de revient moyen, plus-values réalisées et latentes, **totaux en euros**, courbe de valeur, **risque** (volatilité, Sharpe, diversification), **import CSV** de courtier.
- **Simulateur d'investissement mensuel**, **listes de suivi multiples**, **partage par lien**, **résumé du jour** téléchargeable, **notifications Windows** pour les alertes, application **installable et consultable hors ligne** (PWA).

Options : `--port 8080`, `--host`, `--no-browser`, `--csv-dir`, `--log-file`, `-v`.

### Direction artistique « Consensus »

L'interface suit une identité conçue dans Figma (variables, styles de texte, composants et écrans) puis reportée dans le code :

- **Idée** : plusieurs sources convergent vers un cours médian. Le logo montre trois traits qui se rejoignent en un point laiton.
- **Thème sombre uniquement** : fond vert nuit `#0C1714`, marque vert menthe `#7CC4A4`, une seule couleur d'accent, le laiton `#E0AD4F`, réservée au consensus (repère base 100, badge de fiabilité, meilleure valeur d'une comparaison).
- **Typographie** : Barlow pour l'interface et les chiffres, Barlow Condensed pour les tickers, à la manière d'un tableau de cotation (Bahnschrift sous Windows si Barlow n'est pas installée).
- **Accessibilité** : textes au-dessus de 4,5:1 de contraste, palette des graphiques validée pour les daltonismes, hausse et baisse toujours accompagnées d'un symbole ▲ ▼.

Les noms des variables CSS (`--bg`, `--brand`, `--brass`…) correspondent aux variables Figma (`fond`, `marque`, `laiton/texte`…).

## Utilisation en ligne de commande

```bash
# Tickers par défaut (Apple, Microsoft, LVMH, BNP Paribas, Bitcoin) sur 1 an
python -m bourse_tracker

# Tickers et période au choix
python -m bourse_tracker AAPL TSLA AIR.PA -p 6mo -o output/mon_rapport.xlsx
```

| Option | Description | Défaut |
|---|---|---|
| `tickers` | Symboles Yahoo Finance | `AAPL MSFT MC.PA BNP.PA BTC-USD` |
| `-p, --period` | `1mo`, `3mo`, `6mo`, `1y`, `2y`, `5y`, `max` | `1y` |
| `-o, --output` | Chemin du fichier Excel | `output/rapport_<date>.xlsx` |
| `--gsheet` | Exporte aussi vers ce Google Sheet (nom, ID ou URL) | — |
| `--credentials` | Clé JSON du compte de service Google | emplacement gspread |
| `-v, --verbose` | Logs détaillés | — |
| `--log-file` | Enregistre aussi les logs (DEBUG inclus) dans un fichier | — |
| `-s, --source` | Sources par ordre de priorité (voir tableau ci-dessous), ou `all` | `yahoo` |
| `-x, --cross-check` | Croise toutes les sources qui couvrent chaque actif | — |
| `--csv-dir` | Dossier des fichiers `<TICKER>.csv` | `data` |
| `--html [FICHIER]` | Génère aussi un tableau de bord HTML interactif | même nom que le rapport, en `.html` |

```bash
# Garder une trace de chaque exécution
python -m bourse_tracker AAPL MC.PA --log-file logs/bourse.log
```

### Sources de données

```bash
# Cryptos via Coinbase, le reste via Yahoo Finance, puis fichiers CSV en dernier recours
python -m bourse_tracker BTC-USD ETH-EUR AAPL MC.PA --source coinbase,yahoo,csv
```

Les sources sont essayées dans l'ordre indiqué. Si l'une échoue (réseau, ticker inconnu, quota), la suivante prend le relais. Une source qui ne gère pas un ticker est ignorée pour ce ticker.

| Source | Couverture | Clé API |
|---|---|---|
| `yahoo` | Actions, indices, ETF, matières premières (contrats à terme), cryptos, devises | non |
| `coinbase` | Paires crypto (`BTC-USD`, `ETH-EUR`…) | non |
| `kraken` | Paires crypto (720 derniers jours) | non |
| `bitstamp` | Paires crypto | non |
| `fred` | Indices US, pétrole WTI et Brent, gaz naturel, devises (Réserve fédérale de Saint-Louis) | non |
| `twelvedata` | Actions US, devises, or et argent, cryptos | oui, gratuite : variable `TWELVEDATA_API_KEY` |
| `alphavantage` | Actions US, devises, pétrole, gaz | oui, gratuite : variable `ALPHAVANTAGE_API_KEY` |
| `csv` | Vos propres fichiers `data/<TICKER>.csv` (colonnes `Date` et `Close` au minimum, séparateur `,` ou `;`) | non |

La source utilisée pour chaque actif est indiquée dans les logs et dans le tableau de bord.

### Clés API gratuites (Twelve Data, Alpha Vantage)

Elles ajoutent une 3e ou 4e source aux actions US, devises, pétrole et gaz.

1. Créer un compte gratuit sur [Twelve Data](https://twelvedata.com/pricing) (offre Basic) et demander une clé sur [Alpha Vantage](https://www.alphavantage.co/support/#api-key).
2. Copier `.env.example` en `.env` à la racine du projet et y coller les deux clés.
3. Relancer l'application ou la commande : les sources apparaissent comme disponibles.

Le fichier `.env` est ignoré par git : les clés ne sont jamais publiées. Une variable déjà définie dans le système (par exemple avec `setx`) est prioritaire sur le fichier.

Limites des offres gratuites : Twelve Data, 8 requêtes par minute et 800 par jour ; Alpha Vantage, 25 requêtes par jour. L'application garde les cours 10 minutes en cache pour les économiser.

### Croisement des sources

```bash
python -m bourse_tracker BTC-USD CL=F ^GSPC EURUSD=X --source all --cross-check
```

Chaque actif est demandé à **toutes** les sources qui le couvrent (le catalogue connaît le symbole de chaque actif chez chaque fournisseur : `CL=F` chez Yahoo devient `DCOILWTICO` chez FRED). Pour chaque séance :

- le cours retenu est la **médiane** des sources, ce qui neutralise une source aberrante ;
- l'écart de chaque source avec la médiane est mesuré, puis comparé à une tolérance par catégorie (0,5 % en général, 1 % pour les cryptos, 3 % pour les matières premières, où Yahoo donne le contrat à terme et FRED le prix au comptant) ;
- les derniers jours fournis par une seule source secondaire (par exemple la bougie du jour encore en cours) sont écartés.

Couverture réelle avec les sources gratuites :

| Catégorie | Sources sans clé | Avec les clés gratuites |
|---|---|---|
| Cryptomonnaies | 4 (Yahoo, Coinbase, Kraken, Bitstamp) | 5 (+ Twelve Data) |
| Devises | 2 (Yahoo, FRED) | 4 (+ Twelve Data, Alpha Vantage) |
| Pétrole, gaz | 2 (Yahoo, FRED) | 3 (+ Alpha Vantage) |
| Indices US | 2 (Yahoo, FRED) | 2 |
| Actions US | 1 (Yahoo) | 3 (+ Twelve Data, Alpha Vantage) |
| Or, argent | 1 (Yahoo) | 2 (+ Twelve Data) |
| Actions européennes, autres indices et matières premières | 1 (Yahoo) | 1 |

Les plans gratuits des autres fournisseurs ne couvrent pas les actions européennes : l'application l'indique dans la fiche de l'actif plutôt que de le masquer.

### Tableau de bord interactif

```bash
python -m bourse_tracker AAPL MSFT MC.PA --html
```

Produit un fichier HTML autonome (aucune dépendance ni connexion requise pour l'ouvrir) :

- graphique de performance comparée en base 100, avec infobulle au survol et navigation au clavier (flèches) ;
- filtres de période (1 mois, 3 mois, 6 mois, tout) qui recalculent graphiques et indicateurs ;
- tableau des indicateurs triable (performance, volatilité, baisse maximale, tendance) ;
- détail d'un actif au clic : cours et moyennes mobiles 20 / 50 jours ;
- thème clair ou sombre selon le système, palette de couleurs lisible par les daltoniens.

### Export vers Google Sheets

En plus du fichier Excel, le rapport peut être écrit dans un Google Sheet : une feuille **Synthèse**, puis une feuille par actif, mises à jour à chaque exécution.

```bash
python -m bourse_tracker AAPL MC.PA --gsheet "Suivi bourse" --credentials credentials.json
```

`--gsheet` accepte le nom, l'identifiant ou l'URL du classeur.

**Configuration (une seule fois) :**

1. Dans la [console Google Cloud](https://console.cloud.google.com/), créer un projet puis activer les API **Google Sheets** et **Google Drive**.
2. Créer un **compte de service** (IAM et administration → Comptes de service), puis une **clé JSON**. L'enregistrer sous `credentials.json` à la racine du projet. Ce fichier est ignoré par git : ne jamais le publier.
3. Créer un Google Sheet et le **partager en tant qu'éditeur** avec l'adresse e-mail du compte de service (`...@...iam.gserviceaccount.com`).

Sans `--credentials`, gspread cherche la clé à son emplacement par défaut (`%APPDATA%\gspread\service_account.json` sous Windows, `~/.config/gspread/service_account.json` sous Linux/Mac).

### Avec Docker

```bash
docker build -t bourse-tracker .
docker run --rm -v "$(pwd)/output:/app/output" bourse-tracker AAPL MSFT -p 6mo
```

## Tests

```bash
pip install -r requirements-dev.txt
pytest -v
```

Les tests n'utilisent pas le réseau : les indicateurs et la génération Excel sont testés sur des données simulées.

## Structure

```
bourse_tracker/
├── app.py            # Application web locale (serveur HTTP + API JSON)
├── desktop.py        # Application de bureau (fenêtre dédiée)
├── icon.py           # Icône Windows générée en Python pur
├── analysis.py       # Signaux, backtest, bêta, risque, saisonnalité
├── events.py         # Agenda, dividendes, actualités
├── summary.py        # Résumé quotidien en Markdown
├── catalogue.py      # Catalogue des actifs et symbole de chaque source
├── config.py         # Chargement des clés API depuis .env
├── sources.py        # 8 sources de données au format commun
├── crosscheck.py     # Croisement des sources (médiane, écarts, tolérances)
├── fetch.py          # Récupération avec repli entre sources
├── indicators.py     # Calculs financiers (pandas)
├── excel_report.py   # Génération du classeur Excel (openpyxl)
├── gsheet_export.py  # Export vers Google Sheets (gspread)
├── html_dashboard.py # Tableau de bord HTML interactif
├── templates/        # Interface web, gabarit du tableau de bord, graphiques SVG partagés
└── cli.py            # Interface en ligne de commande (argparse)
tests/                # Tests unitaires (pytest)
Dockerfile            # Conteneurisation
.github/workflows/    # Intégration continue
```

## Technologies

Python 3.10+ · pandas · yfinance · openpyxl · gspread (API Google Sheets) · pytest · Docker · GitHub Actions

## Avertissement

Projet pédagogique : les indicateurs ne constituent pas un conseil en investissement.
