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
- Plusieurs sources de données (Yahoo Finance, Coinbase, Alpha Vantage, fichiers CSV) avec repli automatique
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

## Utilisation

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
| `-s, --source` | Sources par ordre de priorité : `yahoo`, `coinbase`, `alphavantage`, `csv` | `yahoo` |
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
| `yahoo` | Actions, indices, ETF, cryptos | non |
| `coinbase` | Paires crypto (`BTC-USD`, `ETH-EUR`…) | non |
| `alphavantage` | Actions (surtout US) | oui, gratuite : variable `ALPHAVANTAGE_API_KEY` |
| `csv` | Vos propres fichiers `data/<TICKER>.csv` (colonnes `Date` et `Close` au minimum, séparateur `,` ou `;`) | non |

La source utilisée pour chaque actif est indiquée dans les logs et dans le tableau de bord.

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
├── sources.py        # Sources de données (Yahoo, Coinbase, Alpha Vantage, CSV)
├── fetch.py          # Récupération avec repli entre sources
├── indicators.py     # Calculs financiers (pandas)
├── excel_report.py   # Génération du classeur Excel (openpyxl)
├── gsheet_export.py  # Export vers Google Sheets (gspread)
├── html_dashboard.py # Tableau de bord HTML interactif
├── templates/        # Gabarit HTML du tableau de bord
└── cli.py            # Interface en ligne de commande (argparse)
tests/                # Tests unitaires (pytest)
Dockerfile            # Conteneurisation
.github/workflows/    # Intégration continue
```

## Technologies

Python 3.10+ · pandas · yfinance · openpyxl · gspread (API Google Sheets) · pytest · Docker · GitHub Actions

## Avertissement

Projet pédagogique : les indicateurs ne constituent pas un conseil en investissement.
