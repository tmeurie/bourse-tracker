"""Point d'entrée en ligne de commande."""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import date
from pathlib import Path

from .config import load_env
from .excel_report import build_report
from .fetch import fetch_many
from .sources import SOURCES, get_sources

DEFAULT_TICKERS = ["AAPL", "MSFT", "MC.PA", "BNP.PA", "BTC-USD"]
VALID_PERIODS = ["1mo", "3mo", "6mo", "1y", "2y", "5y", "max"]
AUTO_HTML = "auto"


def _source_list(value: str) -> list[str]:
    """Valide une liste de sources du type "yahoo,coinbase"."""
    names = [n.strip().lower() for n in value.split(",") if n.strip()]
    unknown = [n for n in names if n not in SOURCES and n != "all"]
    if not names or unknown:
        raise argparse.ArgumentTypeError(
            f"source inconnue : {', '.join(unknown) or value!r} (choix : {', '.join(SOURCES)})"
        )
    return names


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="bourse-tracker",
        description="Récupère des cours de bourse et génère un rapport Excel.",
    )
    parser.add_argument(
        "tickers", nargs="*", default=DEFAULT_TICKERS,
        help=f"Symboles Yahoo Finance (défaut : {' '.join(DEFAULT_TICKERS)})",
    )
    parser.add_argument("-p", "--period", default="1y", choices=VALID_PERIODS, help="Période (défaut : 1y)")
    parser.add_argument(
        "-o", "--output", default=f"output/rapport_{date.today():%Y-%m-%d}.xlsx",
        help="Fichier Excel de sortie",
    )
    parser.add_argument(
        "-s", "--source", default="yahoo", type=_source_list, metavar="SOURCES",
        help="Sources de données par ordre de priorité, séparées par des virgules "
             f"({', '.join(SOURCES)}, ou all ; défaut : yahoo). Une source en échec passe la main à la suivante.",
    )
    parser.add_argument(
        "-x", "--cross-check", action="store_true",
        help="Croise toutes les sources qui couvrent chaque actif : cours médian et rapport d'écarts",
    )
    parser.add_argument(
        "--csv-dir", default="data", metavar="DOSSIER",
        help="Dossier des fichiers <TICKER>.csv pour la source csv (défaut : data)",
    )
    parser.add_argument(
        "--html", metavar="FICHIER", nargs="?", const=AUTO_HTML,
        help="Génère aussi un tableau de bord HTML interactif "
             "(défaut : même nom que le rapport Excel, en .html)",
    )
    parser.add_argument(
        "--gsheet", metavar="CLASSEUR",
        help="Exporte aussi vers Google Sheets (URL, identifiant ou nom du classeur)",
    )
    parser.add_argument(
        "--credentials", metavar="FICHIER_JSON",
        help="Clé JSON du compte de service Google (défaut : emplacement standard de gspread)",
    )
    parser.add_argument("-v", "--verbose", action="store_true", help="Logs détaillés")
    parser.add_argument(
        "--log-file", metavar="FICHIER",
        help="Enregistre aussi les logs (niveau DEBUG inclus) dans ce fichier",
    )
    return parser.parse_args(argv)


def setup_logging(verbose: bool = False, log_file: str | Path | None = None) -> None:
    """Configure les logs : console (INFO, ou DEBUG avec -v) et fichier optionnel (DEBUG)."""
    console = logging.StreamHandler()
    console.setLevel(logging.DEBUG if verbose else logging.INFO)
    console.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%H:%M:%S"))
    handlers: list[logging.Handler] = [console]

    if log_file:
        path = Path(log_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(path, encoding="utf-8")
        file_handler.setLevel(logging.DEBUG)
        file_handler.setFormatter(
            logging.Formatter("%(asctime)s [%(levelname)s] %(name)s : %(message)s", "%Y-%m-%d %H:%M:%S")
        )
        handlers.append(file_handler)

    logging.basicConfig(level=logging.DEBUG, handlers=handlers, force=True)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    setup_logging(args.verbose, args.log_file)
    load_env()

    tickers = [t.upper() for t in args.tickers]
    prices = fetch_many(tickers, args.period, get_sources(args.source, args.csv_dir), cross_check=args.cross_check)
    if not prices:
        logging.error("Aucun ticker n'a pu être récupéré.")
        return 1

    path = build_report(prices, args.output)
    logging.info("Rapport généré : %s (%d/%d tickers)", path, len(prices), len(tickers))

    if args.html:
        from .html_dashboard import build_dashboard

        html_path = Path(args.output).with_suffix(".html") if args.html == AUTO_HTML else args.html
        html_path = build_dashboard(prices, html_path, args.period)
        logging.info("Tableau de bord généré : %s", html_path)

    if args.gsheet:
        from .gsheet_export import export_to_gsheet

        try:
            url = export_to_gsheet(prices, args.gsheet, args.credentials)
        except Exception as exc:
            logging.error("Export Google Sheets impossible : %s", exc)
            return 2
        logging.info("Google Sheet mis à jour : %s", url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
