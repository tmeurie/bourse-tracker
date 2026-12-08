"""Sources de données de marché interchangeables.

Chaque source renvoie un DataFrame normalisé : index ``Date`` (jour, sans fuseau)
et colonnes Open, High, Low, Close, Volume. ``fetch.fetch_prices`` les essaie
dans l'ordre demandé et passe à la suivante en cas d'échec (repli automatique).
"""

from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

COLUMNS = ["Open", "High", "Low", "Close", "Volume"]
PERIOD_DAYS = {"1mo": 31, "3mo": 92, "6mo": 183, "1y": 366, "2y": 731, "5y": 1827, "max": None}
USER_AGENT = "bourse-tracker/1.0"
TIMEOUT = 20


class FetchError(RuntimeError):
    """Levée quand une source ne peut pas fournir de données pour un ticker."""


def normalize(df: pd.DataFrame) -> pd.DataFrame:
    """Met un DataFrame de cours au format commun du projet."""
    if df is None or df.empty or "Close" not in df.columns:
        raise FetchError("aucune donnée")
    out = df.copy()
    for col in COLUMNS:
        if col not in out.columns:
            out[col] = out["Close"] if col != "Volume" else 0
    out = out[COLUMNS].apply(pd.to_numeric, errors="coerce").dropna(subset=["Close"])
    index = pd.to_datetime(out.index)
    if index.tz is not None:
        index = index.tz_localize(None)  # Excel ne gère pas les fuseaux horaires
    out.index = index.normalize()
    out.index.name = "Date"
    out = out[~out.index.duplicated(keep="last")].sort_index()
    if out.empty:
        raise FetchError("aucune donnée")
    return out


def trim(df: pd.DataFrame, period: str) -> pd.DataFrame:
    """Ne garde que la période demandée, comptée depuis la dernière date disponible."""
    days = PERIOD_DAYS[period]
    if days is None or df.empty:
        return df
    return df[df.index >= df.index[-1] - pd.Timedelta(days=days)]


def _get_json(url: str):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


class DataSource(ABC):
    name: str   # identifiant utilisé dans la CLI
    label: str  # nom affiché dans les rapports

    def supports(self, ticker: str) -> bool:
        """Indique si la source peut fournir ce ticker (sinon elle est sautée)."""
        return True

    @abstractmethod
    def fetch(self, ticker: str, period: str) -> pd.DataFrame:
        """Retourne l'historique journalier normalisé, ou lève FetchError."""


class YahooSource(DataSource):
    name, label = "yahoo", "Yahoo Finance"

    def fetch(self, ticker: str, period: str) -> pd.DataFrame:
        import yfinance as yf  # import local : les tests n'ont pas besoin du réseau

        df = yf.Ticker(ticker).history(period=period, auto_adjust=True)
        if df is None or df.empty:
            raise FetchError(f"aucune donnée pour '{ticker}' (ticker invalide ?)")
        return normalize(df)


class CoinbaseSource(DataSource):
    """Cryptomonnaies via l'API publique de Coinbase Exchange (sans clé)."""

    name, label = "coinbase", "Coinbase"
    URL = "https://api.exchange.coinbase.com/products/{product}/candles"
    MAX_CANDLES = 300  # limite de l'API par requête
    PAIR = re.compile(r"^[A-Z0-9]{2,10}-[A-Z]{3,4}$")

    def supports(self, ticker: str) -> bool:
        return bool(self.PAIR.match(ticker.upper()))

    def fetch(self, ticker: str, period: str) -> pd.DataFrame:
        product = urllib.parse.quote(ticker.upper())
        days = PERIOD_DAYS[period]
        end = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        stop = end - timedelta(days=days) if days else None
        rows: list[list] = []
        while stop is None or end > stop:
            start = end - timedelta(days=self.MAX_CANDLES)
            if stop is not None:
                start = max(start, stop)
            query = urllib.parse.urlencode({"granularity": 86400, "start": start.isoformat(), "end": end.isoformat()})
            batch = _get_json(f"{self.URL.format(product=product)}?{query}")
            if isinstance(batch, dict):  # {"message": "NotFound"} pour une paire inconnue
                raise FetchError(f"Coinbase : {batch.get('message', 'réponse inattendue')}")
            if not batch:
                break  # plus d'historique disponible
            rows.extend(batch)
            end = start
        if not rows:
            raise FetchError(f"aucune donnée Coinbase pour '{ticker}'")
        df = pd.DataFrame(rows, columns=["time", "Low", "High", "Open", "Close", "Volume"])
        df.index = pd.to_datetime(df.pop("time"), unit="s")
        return trim(normalize(df), period)


class AlphaVantageSource(DataSource):
    """Actions via Alpha Vantage. Clé gratuite : variable d'environnement ALPHAVANTAGE_API_KEY."""

    name, label = "alphavantage", "Alpha Vantage"
    URL = "https://www.alphavantage.co/query"
    ENV_KEY = "ALPHAVANTAGE_API_KEY"

    def __init__(self, api_key: str | None = None):
        self.api_key = api_key or os.environ.get(self.ENV_KEY)

    def fetch(self, ticker: str, period: str) -> pd.DataFrame:
        if not self.api_key:
            raise FetchError(f"clé API absente (variable {self.ENV_KEY})")
        days = PERIOD_DAYS[period]
        size = "compact" if days is not None and days <= 92 else "full"  # compact = 100 séances
        query = urllib.parse.urlencode({
            "function": "TIME_SERIES_DAILY", "symbol": ticker, "outputsize": size, "apikey": self.api_key,
        })
        data = _get_json(f"{self.URL}?{query}")
        series = data.get("Time Series (Daily)")
        if not series:
            # Message d'erreur, de quota ou d'option payante renvoyé par l'API
            detail = data.get("Error Message") or data.get("Information") or data.get("Note") or "réponse vide"
            raise FetchError(f"Alpha Vantage : {detail}")
        df = pd.DataFrame.from_dict(series, orient="index").rename(columns=lambda c: c.split(". ")[-1].title())
        return trim(normalize(df), period)


class CsvSource(DataSource):
    """Fichiers locaux ``<dossier>/<TICKER>.csv`` (colonnes Date et Close au minimum)."""

    name, label = "csv", "Fichier CSV local"

    def __init__(self, directory: str | Path = "data"):
        self.directory = Path(directory)

    def _path(self, ticker: str) -> Path:
        return self.directory / f"{ticker.upper()}.csv"

    def supports(self, ticker: str) -> bool:
        return self._path(ticker).is_file()

    def fetch(self, ticker: str, period: str) -> pd.DataFrame:
        path = self._path(ticker)
        if not path.is_file():
            raise FetchError(f"fichier introuvable : {path}")
        df = pd.read_csv(path, sep=None, engine="python")  # séparateur , ou ; détecté
        df.columns = [str(c).strip().title() for c in df.columns]
        if "Date" not in df.columns:
            raise FetchError(f"colonne 'Date' absente de {path}")
        df.index = pd.to_datetime(df.pop("Date"), dayfirst=False)
        return trim(normalize(df), period)


SOURCES: dict[str, type[DataSource]] = {
    cls.name: cls for cls in (YahooSource, CoinbaseSource, AlphaVantageSource, CsvSource)
}


def get_sources(names: list[str], csv_dir: str | Path = "data") -> list[DataSource]:
    """Instancie les sources demandées, dans l'ordre de priorité donné."""
    sources = []
    for name in names:
        if name not in SOURCES:
            raise ValueError(f"source inconnue : {name} (choix : {', '.join(SOURCES)})")
        sources.append(CsvSource(csv_dir) if name == "csv" else SOURCES[name]())
    return sources
