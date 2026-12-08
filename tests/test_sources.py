"""Tests des sources de données et du repli automatique (aucun appel réseau)."""

from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

from bourse_tracker import cli, sources
from bourse_tracker.fetch import fetch_prices
from bourse_tracker.sources import (
    AlphaVantageSource, CoinbaseSource, CsvSource, DataSource, FetchError, get_sources, normalize, trim,
)


def make_df(n=10, start="2025-01-01"):
    idx = pd.date_range(start, periods=n, freq="D")
    return pd.DataFrame({"Close": range(100, 100 + n)}, index=idx)


# ---------- Normalisation ----------

def test_normalize_format_commun():
    idx = pd.to_datetime(["2025-01-03 15:30", "2025-01-01 15:30", "2025-01-03 15:30"]).tz_localize("Europe/Paris")
    df = normalize(pd.DataFrame({"Close": ["12.5", "10", "13"]}, index=idx))
    assert list(df.columns) == ["Open", "High", "Low", "Close", "Volume"]
    assert df.index.tz is None and df.index.name == "Date"
    assert list(df.index.strftime("%Y-%m-%d")) == ["2025-01-01", "2025-01-03"]  # trié, sans doublon
    assert df["Close"].iloc[-1] == 13.0  # la dernière valeur du doublon est gardée


def test_normalize_vide():
    with pytest.raises(FetchError):
        normalize(pd.DataFrame())


def test_trim_garde_la_periode():
    df = normalize(make_df(n=100))
    assert len(trim(df, "1mo")) == 32  # 31 jours + le jour de départ
    assert len(trim(df, "max")) == 100


# ---------- Fichiers CSV ----------

def test_csv_source(tmp_path):
    (tmp_path / "TEST.csv").write_text("date;close;volume\n2025-01-02;11;5\n2025-01-01;10;4\n", encoding="utf-8")
    source = CsvSource(tmp_path)
    assert source.resolve("test") == "TEST" and source.resolve("AUTRE") is None
    df = source.fetch("TEST", "1y")
    assert list(df["Close"]) == [10.0, 11.0]
    assert df["Volume"].iloc[0] == 4


def test_csv_sans_colonne_date(tmp_path):
    (tmp_path / "X.csv").write_text("close\n10\n", encoding="utf-8")
    with pytest.raises(FetchError, match="Date"):
        CsvSource(tmp_path).fetch("X", "1y")


# ---------- Coinbase ----------

def test_coinbase_resolve():
    source = CoinbaseSource()
    assert source.resolve("BTC-USD") == "BTC-USD" and source.resolve("eth-eur") == "ETH-EUR"
    assert source.resolve("AAPL") is None and source.resolve("MC.PA") is None


def test_coinbase_pagination(monkeypatch):
    calls = []

    def fake_get_json(url):
        calls.append(url)
        if len(calls) > 2:
            return []
        today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        # Format Coinbase : [time, low, high, open, close, volume], du plus récent au plus ancien
        return [[int((today - timedelta(days=d + 300 * (len(calls) - 1))).timestamp()), 1, 3, 2, 2.5, 10]
                for d in range(300)]

    monkeypatch.setattr(sources, "_get_json", fake_get_json)
    df = CoinbaseSource().fetch("BTC-USD", "1y")
    assert len(calls) == 2  # 366 jours demandés, 300 bougies max par requête
    assert df.index.is_monotonic_increasing
    assert df["Close"].iloc[0] == 2.5 and df["Open"].iloc[0] == 2


def test_coinbase_paire_inconnue(monkeypatch):
    monkeypatch.setattr(sources, "_get_json", lambda url: {"message": "NotFound"})
    with pytest.raises(FetchError, match="NotFound"):
        CoinbaseSource().fetch("XXX-USD", "1mo")


# ---------- Alpha Vantage ----------

def test_alphavantage_sans_cle(monkeypatch):
    monkeypatch.delenv(AlphaVantageSource.key_env, raising=False)
    with pytest.raises(FetchError, match="clé API"):
        AlphaVantageSource().fetch("IBM", "1y")


def test_alphavantage_parse(monkeypatch):
    payload = {"Time Series (Daily)": {
        "2025-01-02": {"1. open": "10", "2. high": "12", "3. low": "9", "4. close": "11", "5. volume": "100"},
        "2025-01-01": {"1. open": "9", "2. high": "10", "3. low": "8", "4. close": "10", "5. volume": "50"},
    }}
    monkeypatch.setattr(sources, "_get_json", lambda url: payload)
    df = AlphaVantageSource(api_key="test").fetch("IBM", "1y")
    assert list(df["Close"]) == [10.0, 11.0]
    assert df["High"].iloc[1] == 12.0


def test_alphavantage_message_erreur(monkeypatch):
    monkeypatch.setattr(sources, "_get_json", lambda url: {"Information": "Limite de requêtes atteinte"})
    with pytest.raises(FetchError, match="Limite"):
        AlphaVantageSource(api_key="test").fetch("IBM", "1y")


# ---------- Repli entre sources ----------

class FakeSource(DataSource):
    def __init__(self, name, ok=True, supported=True):
        self.name = self.label = name
        self.ok, self.supported, self.calls = ok, supported, 0

    def resolve(self, ticker):
        return ticker if self.supported else None

    def fetch(self, ticker, period):
        self.calls += 1
        if not self.ok:
            raise FetchError("panne")
        return normalize(make_df())


def test_repli_sur_la_source_suivante():
    first, skipped, second = FakeSource("A", ok=False), FakeSource("B", supported=False), FakeSource("C")
    df = fetch_prices("AAA", "1y", [first, skipped, second])
    assert df.attrs["source"] == "C"
    assert (first.calls, skipped.calls, second.calls) == (1, 0, 1)


def test_toutes_les_sources_echouent():
    with pytest.raises(FetchError, match="A : panne"):
        fetch_prices("AAA", "1y", [FakeSource("A", ok=False)])


def test_get_sources_ordre_et_csv(tmp_path):
    found = get_sources(["csv", "yahoo"], csv_dir=tmp_path)
    assert [s.name for s in found] == ["csv", "yahoo"]
    assert found[0].directory == tmp_path
    with pytest.raises(ValueError):
        get_sources(["inconnue"])


# ---------- CLI ----------

def test_cli_option_source():
    assert cli.parse_args(["AAPL"]).source == ["yahoo"]
    assert cli.parse_args(["AAPL", "-s", "Yahoo, coinbase"]).source == ["yahoo", "coinbase"]
    with pytest.raises(SystemExit):
        cli.parse_args(["AAPL", "--source", "yahoo,bloomberg"])
