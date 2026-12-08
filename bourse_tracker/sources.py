"""Sources de données de marché interchangeables.

Chaque source renvoie un DataFrame normalisé : index ``Date`` (jour, sans fuseau)
et colonnes Open, High, Low, Close, Volume. Le symbole à demander à chaque source
est déterminé par ``DataSource.resolve`` à partir du catalogue d'instruments.
"""

from __future__ import annotations

import io
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from . import catalogue

COLUMNS = ["Open", "High", "Low", "Close", "Volume"]
PERIOD_DAYS = {"1mo": 31, "3mo": 92, "6mo": 183, "1y": 366, "2y": 731, "5y": 1827, "max": None}
USER_AGENT = "bourse-tracker/1.0"
TIMEOUT = 20
CRYPTO_PAIR = re.compile(r"^([A-Z0-9]{2,10})-([A-Z]{3,4})$")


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


def _get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return response.read()


def _get_json(url: str):
    return json.loads(_get(url).decode("utf-8"))


def _get_text(url: str) -> str:
    return _get(url).decode("utf-8")


def _start_date(period: str) -> datetime | None:
    days = PERIOD_DAYS[period]
    return None if days is None else datetime.now(timezone.utc) - timedelta(days=days + 7)


class DataSource(ABC):
    name: str            # identifiant utilisé dans la CLI
    label: str           # nom affiché dans les rapports
    key_env: str = ""    # variable d'environnement de la clé API, si nécessaire
    key_url: str = ""    # page où obtenir une clé gratuite
    generic = False      # True : accepte tout ticker absent du catalogue

    @property
    def available(self) -> bool:
        """False si la source exige une clé API qui n'est pas configurée."""
        return not self.key_env or bool(os.environ.get(self.key_env))

    def resolve(self, ticker: str) -> str | None:
        """Symbole à demander à cette source pour ce ticker, ou None si elle ne le couvre pas."""
        instrument = catalogue.get(ticker)
        if instrument is not None:
            return instrument.symbol(self.name)
        return self.default_symbol(ticker.upper())

    def default_symbol(self, ticker: str) -> str | None:
        """Symbole pour un ticker hors catalogue."""
        return ticker if self.generic else None

    @abstractmethod
    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        """Retourne l'historique journalier normalisé, ou lève FetchError."""


# ---------------------------------------------------------------- Généralistes

class YahooSource(DataSource):
    name, label, generic = "yahoo", "Yahoo Finance", True

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        import yfinance as yf  # import local : les tests n'ont pas besoin du réseau

        df = yf.Ticker(symbol).history(period=period, auto_adjust=True)
        if df is None or df.empty:
            raise FetchError(f"aucune donnée pour '{symbol}' (ticker invalide ?)")
        return normalize(df)


class AlphaVantageSource(DataSource):
    """Actions, devises (symbole ``FX:EUR/USD``) et matières premières (``COMMODITY:WTI``)."""

    name, label, generic = "alphavantage", "Alpha Vantage", True
    key_env = "ALPHAVANTAGE_API_KEY"
    key_url = "https://www.alphavantage.co/support/#api-key"
    URL = "https://www.alphavantage.co/query"

    def __init__(self, api_key: str | None = None):
        self.api_key = api_key or os.environ.get(self.key_env)

    @property
    def available(self) -> bool:
        return bool(self.api_key)

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        if not self.api_key:
            raise FetchError(f"clé API absente (variable {self.key_env})")
        days = PERIOD_DAYS[period]
        size = "compact" if days is not None and days <= 92 else "full"  # compact = 100 séances
        if symbol.startswith("COMMODITY:"):
            params = {"function": symbol.split(":", 1)[1], "interval": "daily"}
        elif symbol.startswith("FX:"):
            base, quote = symbol.split(":", 1)[1].split("/")
            params = {"function": "FX_DAILY", "from_symbol": base, "to_symbol": quote, "outputsize": size}
        else:
            params = {"function": "TIME_SERIES_DAILY", "symbol": symbol, "outputsize": size}
        data = _get_json(f"{self.URL}?{urllib.parse.urlencode({**params, 'apikey': self.api_key})}")

        if isinstance(data.get("data"), list):  # matières premières : [{"date", "value"}]
            df = pd.DataFrame(data["data"]).rename(columns={"value": "Close"})
            if df.empty:
                raise FetchError("Alpha Vantage : série vide")
            df.index = pd.to_datetime(df.pop("date"))
            return trim(normalize(df), period)

        series = next((v for k, v in data.items() if k.startswith("Time Series")), None)
        if not series:
            # Message d'erreur, de quota ou d'option payante renvoyé par l'API
            detail = data.get("Error Message") or data.get("Information") or data.get("Note") or "réponse vide"
            raise FetchError(f"Alpha Vantage : {detail}")
        df = pd.DataFrame.from_dict(series, orient="index").rename(columns=lambda c: c.split(". ")[-1].title())
        return trim(normalize(df), period)


class TwelveDataSource(DataSource):
    """Actions US, devises (``EUR/USD``), métaux (``XAU/USD``) et cryptos. Clé gratuite."""

    name, label, generic = "twelvedata", "Twelve Data", True
    key_env = "TWELVEDATA_API_KEY"
    key_url = "https://twelvedata.com/pricing"
    URL = "https://api.twelvedata.com/time_series"

    def __init__(self, api_key: str | None = None):
        self.api_key = api_key or os.environ.get(self.key_env)

    @property
    def available(self) -> bool:
        return bool(self.api_key)

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        if not self.api_key:
            raise FetchError(f"clé API absente (variable {self.key_env})")
        days = PERIOD_DAYS[period]
        size = 5000 if days is None else min(5000, days + 7)
        query = urllib.parse.urlencode({"symbol": symbol, "interval": "1day", "outputsize": size,
                                        "apikey": self.api_key})
        data = _get_json(f"{self.URL}?{query}")
        if data.get("status") == "error" or not data.get("values"):
            raise FetchError(f"Twelve Data : {data.get('message', 'réponse vide')}")
        df = pd.DataFrame(data["values"]).rename(columns=str.title)
        df.index = pd.to_datetime(df.pop("Datetime"))
        return trim(normalize(df), period)


class FredSource(DataSource):
    """Séries de la Réserve fédérale de Saint-Louis (FRED) : indices US, pétrole, gaz, devises. Sans clé."""

    name, label = "fred", "FRED (Fed de Saint-Louis)"
    URL = "https://fred.stlouisfed.org/graph/fredgraph.csv"

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        params = {"id": symbol}
        start = _start_date(period)
        if start is not None:
            params["cosd"] = start.strftime("%Y-%m-%d")
        text = _get_text(f"{self.URL}?{urllib.parse.urlencode(params)}")
        if not text.lstrip().lower().startswith(("observation_date", "date")):
            raise FetchError(f"FRED : série inconnue '{symbol}'")
        df = pd.read_csv(io.StringIO(text))
        df.columns = ["Date", "Close"]
        df.index = pd.to_datetime(df.pop("Date"))
        return trim(normalize(df), period)  # les jours sans cotation (".") sont écartés


# ---------------------------------------------------------------- Cryptomonnaies

class CryptoSource(DataSource):
    """Base des plateformes crypto : ne couvrent que les paires du type ``BTC-USD``."""

    def default_symbol(self, ticker: str) -> str | None:
        match = CRYPTO_PAIR.match(ticker)
        return self.pair_symbol(*match.groups()) if match else None

    def pair_symbol(self, base: str, quote: str) -> str:
        raise NotImplementedError


class CoinbaseSource(CryptoSource):
    """API publique de Coinbase Exchange (sans clé)."""

    name, label = "coinbase", "Coinbase"
    URL = "https://api.exchange.coinbase.com/products/{product}/candles"
    MAX_CANDLES = 300  # limite de l'API par requête

    def pair_symbol(self, base: str, quote: str) -> str:
        return f"{base}-{quote}"

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        product = urllib.parse.quote(symbol)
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
            raise FetchError(f"aucune donnée Coinbase pour '{symbol}'")
        df = pd.DataFrame(rows, columns=["time", "Low", "High", "Open", "Close", "Volume"])
        df.index = pd.to_datetime(df.pop("time"), unit="s")
        return trim(normalize(df), period)


class KrakenSource(CryptoSource):
    """API publique de Kraken (sans clé). Historique limité aux 720 derniers jours."""

    name, label = "kraken", "Kraken"
    URL = "https://api.kraken.com/0/public/OHLC"

    def pair_symbol(self, base: str, quote: str) -> str:
        return f"{catalogue._KRAKEN_BASE.get(base, base)}{quote}"

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        params = {"pair": symbol, "interval": 1440}
        start = _start_date(period)
        if start is not None:
            params["since"] = int(start.timestamp())
        data = _get_json(f"{self.URL}?{urllib.parse.urlencode(params)}")
        if data.get("error"):
            raise FetchError(f"Kraken : {', '.join(data['error'])}")
        rows = next((v for k, v in data.get("result", {}).items() if k != "last"), [])
        if not rows:
            raise FetchError(f"aucune donnée Kraken pour '{symbol}'")
        df = pd.DataFrame(rows, columns=["time", "Open", "High", "Low", "Close", "vwap", "Volume", "count"])
        df.index = pd.to_datetime(df.pop("time"), unit="s")
        return trim(normalize(df), period)


class BitstampSource(CryptoSource):
    """API publique de Bitstamp (sans clé). 1 000 jours d'historique maximum par requête."""

    name, label = "bitstamp", "Bitstamp"
    URL = "https://www.bitstamp.net/api/v2/ohlc/{pair}/"

    def pair_symbol(self, base: str, quote: str) -> str:
        return f"{base}{quote}".lower()

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        days = PERIOD_DAYS[period]
        limit = 1000 if days is None else min(1000, days + 1)
        url = self.URL.format(pair=urllib.parse.quote(symbol)) + "?" + urllib.parse.urlencode({"step": 86400, "limit": limit})
        try:
            data = _get_json(url)
        except urllib.error.HTTPError as exc:  # paire inconnue : 404
            raise FetchError(f"Bitstamp : paire '{symbol}' introuvable ({exc.code})") from exc
        rows = data.get("data", {}).get("ohlc", [])
        if not rows:
            raise FetchError(f"aucune donnée Bitstamp pour '{symbol}'")
        df = pd.DataFrame(rows).rename(columns=str.title)
        df.index = pd.to_datetime(pd.to_numeric(df.pop("Timestamp")), unit="s")
        return trim(normalize(df), period)


# ---------------------------------------------------------------- Fichiers locaux

class CsvSource(DataSource):
    """Fichiers locaux ``<dossier>/<TICKER>.csv`` (colonnes Date et Close au minimum)."""

    name, label = "csv", "Fichier CSV local"

    def __init__(self, directory: str | Path = "data"):
        self.directory = Path(directory)

    def _path(self, ticker: str) -> Path:
        safe = re.sub(r"[^A-Z0-9.\-_^=]", "_", ticker.upper())
        return self.directory / f"{safe}.csv"

    def resolve(self, ticker: str) -> str | None:
        return ticker.upper() if self._path(ticker).is_file() else None

    def fetch(self, symbol: str, period: str) -> pd.DataFrame:
        path = self._path(symbol)
        if not path.is_file():
            raise FetchError(f"fichier introuvable : {path}")
        df = pd.read_csv(path, sep=None, engine="python")  # séparateur , ou ; détecté
        df.columns = [str(c).strip().title() for c in df.columns]
        if "Date" not in df.columns:
            raise FetchError(f"colonne 'Date' absente de {path}")
        df.index = pd.to_datetime(df.pop("Date"))
        return trim(normalize(df), period)


SOURCES: dict[str, type[DataSource]] = {
    cls.name: cls for cls in (YahooSource, CoinbaseSource, KrakenSource, BitstampSource, FredSource,
                              TwelveDataSource, AlphaVantageSource, CsvSource)
}


def get_sources(names: list[str], csv_dir: str | Path = "data") -> list[DataSource]:
    """Instancie les sources demandées, dans l'ordre de priorité donné ("all" = toutes)."""
    if "all" in names:
        names = list(SOURCES)
    sources = []
    for name in names:
        if name not in SOURCES:
            raise ValueError(f"source inconnue : {name} (choix : {', '.join(SOURCES)})")
        sources.append(CsvSource(csv_dir) if name == "csv" else SOURCES[name]())
    return sources
