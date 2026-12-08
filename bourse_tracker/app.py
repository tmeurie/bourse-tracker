"""Application web locale de Bourse Tracker.

Lancement : ``python -m bourse_tracker.app`` puis ouvrir http://127.0.0.1:8000

Le serveur (bibliothèque standard uniquement) expose une petite API JSON
consommée par l'interface ``templates/app.html`` :

- ``GET /api/config``       catalogue d'instruments, sources disponibles, périodes ;
- ``GET /api/prices``       cours et indicateurs (``tickers``, ``period``, ``sources``, ``cross``) ;
- ``GET /api/report.xlsx``  rapport Excel des mêmes données, à télécharger ;
- ``GET /api/prices.csv``   historique brut (OHLCV) au format CSV.
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import tempfile
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable
from urllib.parse import parse_qs, urlsplit

import pandas as pd

from . import catalogue
from .cli import VALID_PERIODS, setup_logging
from .crosscheck import fetch_crosschecked
from .config import load_env
from .excel_report import build_report
from .fetch import fetch_prices
from .html_dashboard import asset_data
from .sources import SOURCES, get_sources

logger = logging.getLogger(__name__)

TEMPLATES = Path(__file__).parent / "templates"
STATIC_FILES = {
    "/": ("app.html", "text/html; charset=utf-8"),
    "/static/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/static/charts.js": ("charts.js", "text/javascript; charset=utf-8"),
    "/static/base.css": ("base.css", "text/css; charset=utf-8"),
}
JSON_TYPE = "application/json; charset=utf-8"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
TICKER_RE = re.compile(r"^[A-Z0-9.\-^=]{1,20}$")
MAX_TICKERS = 8
CACHE_TTL = 600  # secondes
DEFAULT_WATCHLIST = ["AAPL", "MC.PA", "^FCHI", "CL=F", "GC=F", "BTC-USD", "EURUSD=X"]


class ApiError(Exception):
    """Requête invalide : renvoyée au client avec un code 400."""


Response = tuple[int, str, bytes, dict]


def _json(data, status: int = 200) -> Response:
    return status, JSON_TYPE, json.dumps(data, ensure_ascii=False).encode("utf-8"), {"Cache-Control": "no-store"}


class MarketService:
    """Récupère les cours (repli ou croisement des sources) avec un cache mémoire."""

    def __init__(self, csv_dir: str | Path = "data", ttl: float = CACHE_TTL,
                 fetcher: Callable | None = None, crosschecker: Callable | None = None):
        self.csv_dir = csv_dir
        self.ttl = ttl
        self.fetcher = fetcher or fetch_prices
        self.crosschecker = crosschecker or fetch_crosschecked
        self._cache: dict[tuple, tuple[float, pd.DataFrame]] = {}
        self._lock = threading.Lock()

    def prices(self, ticker: str, period: str, source_names: list[str], cross: bool,
               max_age: float | None = None) -> pd.DataFrame:
        key = (ticker, period, tuple(source_names), cross)
        now = time.monotonic()
        ttl = min(self.ttl, max_age) if max_age else self.ttl
        with self._lock:
            hit = self._cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
        sources = get_sources(source_names, self.csv_dir)
        df = (self.crosschecker if cross else self.fetcher)(ticker, period, sources)
        with self._lock:
            self._cache[key] = (now, df)
        return df

    def many(self, tickers: list[str], period: str, source_names: list[str], cross: bool, max_age: float | None = None):
        """Récupère plusieurs actifs en parallèle. Retourne (données par ticker, erreurs par ticker)."""
        def job(ticker):
            try:
                return ticker, self.prices(ticker, period, source_names, cross, max_age), None
            except Exception as exc:
                logger.warning("Échec pour %s : %s", ticker, exc)
                return ticker, None, str(exc)

        with ThreadPoolExecutor(max_workers=min(6, len(tickers))) as pool:
            results = list(pool.map(job, tickers))
        prices = {t: df for t, df, err in results if df is not None}
        errors = {t: err for t, df, err in results if err is not None}
        return prices, errors


def _one(query: dict, name: str, default: str) -> str:
    values = query.get(name)
    return values[0] if values else default


def parse_query(query: dict) -> tuple[list[str], str, list[str], bool]:
    """Valide les paramètres communs : tickers, période, sources, croisement."""
    tickers = [t.strip().upper() for t in _one(query, "tickers", "").split(",") if t.strip()]
    tickers = list(dict.fromkeys(tickers))  # sans doublon, ordre conservé
    if not tickers:
        raise ApiError("Indiquez au moins un actif.")
    if len(tickers) > MAX_TICKERS:
        raise ApiError(f"{MAX_TICKERS} actifs maximum par requête.")
    bad = [t for t in tickers if not TICKER_RE.match(t)]
    if bad:
        raise ApiError(f"Symbole invalide : {', '.join(bad)}")

    period = _one(query, "period", "1y")
    if period not in VALID_PERIODS:
        raise ApiError(f"Période invalide : {period}")

    sources = [s.strip().lower() for s in _one(query, "sources", "yahoo").split(",") if s.strip()]
    unknown = [s for s in sources if s not in SOURCES]
    if not sources or unknown:
        raise ApiError(f"Source inconnue : {', '.join(unknown) or '(aucune)'}")

    cross = _one(query, "cross", "0") in ("1", "true", "oui")
    return tickers, period, sources, cross


class App:
    """Routage des requêtes, indépendant du serveur HTTP (testable directement)."""

    def __init__(self, service: MarketService | None = None, default_sources: list[str] | None = None):
        self.service = service or MarketService()
        self.default_sources = default_sources or list(SOURCES)

    def handle(self, path: str, query: dict) -> Response:
        if path in STATIC_FILES:
            name, ctype = STATIC_FILES[path]
            return 200, ctype, (TEMPLATES / name).read_bytes(), {"Cache-Control": "no-cache"}
        if path == "/api/config":
            return _json(self.config())
        if path == "/api/prices":
            return self.prices(query)
        if path == "/api/report.xlsx":
            return self.report(query)
        if path == "/api/prices.csv":
            return self.csv(query)
        return _json({"error": "Page introuvable."}, 404)

    def config(self) -> dict:
        sources = get_sources(list(SOURCES))
        return {
            "categories": catalogue.CATEGORIES,
            "instruments": [i.to_dict() for i in catalogue.INSTRUMENTS],
            "sources": [{"name": s.name, "label": s.label, "available": s.available, "key_env": s.key_env,
                         "key_url": s.key_url}
                        for s in sources],
            "default_sources": [s for s in self.default_sources if s in SOURCES],
            "periods": VALID_PERIODS,
            "watchlist": DEFAULT_WATCHLIST,
            "max_tickers": MAX_TICKERS,
        }

    def prices(self, query: dict) -> Response:
        tickers, period, sources, cross = parse_query(query)
        try:
            max_age = max(30, min(3600, int(_one(query, "maxage", "0")))) if _one(query, "maxage", "") else None
        except ValueError:
            raise ApiError("maxage doit être un nombre de secondes.") from None
        prices, errors = self.service.many(tickers, period, sources, cross, max_age)
        return _json({
            "period": period,
            "cross": cross,
            "assets": [asset_data(t, prices[t]) for t in tickers if t in prices],
            "errors": errors,
        })

    def csv(self, query: dict) -> Response:
        tickers, period, sources, cross = parse_query(query)
        prices, errors = self.service.many(tickers, period, sources, cross)
        if not prices:
            raise ApiError("Aucune donnée à exporter : " + " ; ".join(errors.values()))
        frames = []
        for t in tickers:
            if t in prices:
                df = prices[t][["Open", "High", "Low", "Close", "Volume"]].copy()
                df.insert(0, "Ticker", t)
                frames.append(df)
        body = pd.concat(frames).reset_index().to_csv(index=False, float_format="%.4f").encode("utf-8-sig")
        filename = f"bourse-tracker_{date.today():%Y-%m-%d}.csv"
        return 200, "text/csv; charset=utf-8", body, {"Content-Disposition": f'attachment; filename="{filename}"'}

    def report(self, query: dict) -> Response:
        tickers, period, sources, cross = parse_query(query)
        prices, errors = self.service.many(tickers, period, sources, cross)
        if not prices:
            raise ApiError("Aucune donnée à exporter : " + " ; ".join(errors.values()))
        with tempfile.TemporaryDirectory() as tmp:
            path = build_report({t: prices[t] for t in tickers if t in prices}, Path(tmp) / "rapport.xlsx")
            body = path.read_bytes()
        filename = f"bourse-tracker_{date.today():%Y-%m-%d}.xlsx"
        return 200, XLSX_TYPE, body, {"Content-Disposition": f'attachment; filename="{filename}"'}


def make_handler(app: App) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "BourseTracker"

        def do_GET(self):  # noqa: N802 (nom imposé par http.server)
            parts = urlsplit(self.path)
            try:
                status, ctype, body, headers = app.handle(parts.path, parse_qs(parts.query))
            except ApiError as exc:
                status, ctype, body, headers = _json({"error": str(exc)}, 400)
            except Exception:
                logger.exception("Erreur interne sur %s", self.path)
                status, ctype, body, headers = _json({"error": "Erreur interne du serveur."}, 500)
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt, *args):
            logger.debug("%s - %s", self.address_string(), fmt % args)

    return Handler


def create_server(host: str = "127.0.0.1", port: int = 8000, app: App | None = None) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(app or App()))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="bourse-tracker-app", description="Lance l'application web locale.")
    parser.add_argument("--host", default="127.0.0.1", help="Adresse d'écoute (défaut : 127.0.0.1, machine locale)")
    parser.add_argument("--port", type=int, default=8000, help="Port (défaut : 8000)")
    parser.add_argument("--csv-dir", default="data", help="Dossier des fichiers CSV (défaut : data)")
    parser.add_argument("--no-browser", action="store_true", help="Ne pas ouvrir le navigateur")
    parser.add_argument("-v", "--verbose", action="store_true", help="Logs détaillés")
    parser.add_argument("--log-file", help="Enregistre aussi les logs dans ce fichier")
    args = parser.parse_args(argv)
    setup_logging(args.verbose, args.log_file)
    load_env()

    server = create_server(args.host, args.port, App(MarketService(args.csv_dir)))
    url = f"http://{args.host}:{server.server_address[1]}/"
    logging.info("Bourse Tracker est disponible sur %s (Ctrl+C pour arrêter)", url)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logging.info("Arrêt du serveur.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
