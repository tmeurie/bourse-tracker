"""Tests du catalogue, des nouvelles sources et du croisement des données (sans réseau)."""

import pandas as pd
import pytest

from bourse_tracker import catalogue, crosscheck, sources
from bourse_tracker.crosscheck import consolidate, fetch_crosschecked, tolerance_for
from bourse_tracker.sources import (
    BitstampSource, DataSource, FetchError, FredSource, KrakenSource, TwelveDataSource, YahooSource, normalize,
)


def frame(closes, start="2025-01-01"):
    idx = pd.date_range(start, periods=len(closes), freq="D")
    return normalize(pd.DataFrame({"Close": closes}, index=idx))


# ---------- Catalogue ----------

def test_catalogue_categories_et_recherche():
    assert {"Actions US", "Actions Europe", "Indices", "Matières premières", "Cryptomonnaies", "Devises"} <= set(
        catalogue.CATEGORIES)
    assert len(catalogue.INSTRUMENTS) >= 40
    assert len({i.id for i in catalogue.INSTRUMENTS}) == len(catalogue.INSTRUMENTS)  # pas de doublon
    assert catalogue.search("pétrole")[0].category == "Matières premières"
    assert catalogue.search("btc")[0].id == "BTC-USD"
    assert {"NVDA", "AMD", "TSM", "SMH"} <= {i.id for i in catalogue.INSTRUMENTS if i.category == "Semi-conducteurs et IA"}
    assert catalogue.search("") == []


def test_resolution_des_symboles_par_source():
    assert YahooSource().resolve("cl=f") == "CL=F"
    assert FredSource().resolve("CL=F") == "DCOILWTICO"
    assert FredSource().resolve("AAPL") is None            # FRED ne couvre que le catalogue
    assert KrakenSource().resolve("BTC-USD") == "XBTUSD"
    assert BitstampSource().resolve("ETH-USD") == "ethusd"
    assert KrakenSource().resolve("LINK-EUR") == "LINKEUR"  # paire hors catalogue
    assert TwelveDataSource().resolve("GC=F") == "XAU/USD"
    assert YahooSource().resolve("XYZ.PA") == "XYZ.PA"      # ticker libre accepté


# ---------- Nouvelles sources (API simulées) ----------

def test_kraken(monkeypatch):
    payload = {"error": [], "result": {"XXBTZUSD": [
        [1735689600, "10", "12", "9", "11", "10.5", "3", 7],
        [1735776000, "11", "13", "10", "12", "11.5", "4", 8],
    ], "last": 1735776000}}
    monkeypatch.setattr(sources, "_get_json", lambda url: payload)
    df = KrakenSource().fetch("XBTUSD", "1y")
    assert list(df["Close"]) == [11.0, 12.0] and df["Volume"].iloc[1] == 4.0


def test_kraken_erreur(monkeypatch):
    monkeypatch.setattr(sources, "_get_json", lambda url: {"error": ["EQuery:Unknown asset pair"]})
    with pytest.raises(FetchError, match="Unknown asset pair"):
        KrakenSource().fetch("ABCUSD", "1y")


def test_bitstamp(monkeypatch):
    payload = {"data": {"pair": "BTC/USD", "ohlc": [
        {"timestamp": "1735689600", "open": "10", "high": "12", "low": "9", "close": "11", "volume": "3"},
    ]}}
    monkeypatch.setattr(sources, "_get_json", lambda url: payload)
    assert BitstampSource().fetch("btcusd", "1y")["Close"].iloc[0] == 11.0


def test_fred_ignore_les_jours_sans_cotation(monkeypatch):
    csv = "observation_date,DCOILWTICO\n2025-01-01,.\n2025-01-02,70.5\n2025-01-03,71\n"
    monkeypatch.setattr(sources, "_get_text", lambda url: csv)
    df = FredSource().fetch("DCOILWTICO", "1y")
    assert list(df["Close"]) == [70.5, 71.0]


def test_fred_serie_inconnue(monkeypatch):
    monkeypatch.setattr(sources, "_get_text", lambda url: "<html>Not found</html>")
    with pytest.raises(FetchError, match="série inconnue"):
        FredSource().fetch("XXX", "1y")


def test_twelvedata(monkeypatch):
    payload = {"values": [
        {"datetime": "2025-01-02", "open": "1", "high": "2", "low": "1", "close": "1.5", "volume": "10"},
        {"datetime": "2025-01-01", "open": "1", "high": "2", "low": "1", "close": "1.2", "volume": "10"},
    ], "status": "ok"}
    monkeypatch.setattr(sources, "_get_json", lambda url: payload)
    df = TwelveDataSource(api_key="test").fetch("AAPL", "1y")
    assert list(df["Close"]) == [1.2, 1.5]


def test_sources_a_cle_non_configuree(monkeypatch):
    monkeypatch.delenv("TWELVEDATA_API_KEY", raising=False)
    assert not TwelveDataSource().available
    assert YahooSource().available and KrakenSource().available


# ---------- Croisement ----------

def test_consolidation_mediane_et_ecarts():
    frames = {
        "A": frame([100, 100, 100, 100]),
        "B": frame([100.5, 100, 100, 100]),
        "C": frame([99.5, 100, 100, 110]),  # dernier jour hors tolérance
    }
    df, report = consolidate(frames, tolerance=1.0)
    assert list(df["Close"]) == [100, 100, 100, 100]  # médiane des 3 sources
    assert report["n_sources"] == 3 and report["compared_days"] == 4
    assert report["divergent_days"] == 1
    assert report["status"] == "ecarts"  # 1 jour sur 4 au-delà de la tolérance
    by_source = {s["source"]: s for s in report["sources"]}
    assert by_source["C"]["max_gap"] == pytest.approx(10.0)
    assert by_source["A"]["mean_gap"] == 0
    assert df.attrs["source"] == "Consolidé (3 sources)"


def test_consolidation_concordante_avec_calendriers_differents():
    # B ne cote pas le premier jour (ex. week-end) : on compare sur les jours communs
    df, report = consolidate({"A": frame([10, 11, 12]), "B": frame([11, 12], start="2025-01-02")}, tolerance=0.5)
    assert len(df) == 3 and report["compared_days"] == 2
    assert report["status"] == "concordant"
    assert df["Open"].notna().all()


def test_consolidation_source_unique():
    _, report = consolidate({"A": frame([1, 2, 3])})
    assert report["status"] == "unique" and report["mean_gap"] is None


class Fake(DataSource):
    def __init__(self, label, closes=None, covers=True, available=True):
        self.name = self.label = label
        self.closes, self.covers, self._available = closes, covers, available

    @property
    def available(self):
        return self._available

    def resolve(self, ticker):
        return ticker if self.covers else None

    def fetch(self, symbol, period):
        if self.closes is None:
            raise FetchError("panne")
        return frame(self.closes)


def test_fetch_crosschecked_ignore_les_sources_inutilisables():
    src = [Fake("A", [10, 10]), Fake("B", None), Fake("C", [10, 10.01]), Fake("D", covers=False),
           Fake("E", [1, 1], available=False)]
    df = fetch_crosschecked("XYZ", "1y", src)
    report = df.attrs["crosscheck"]
    assert [s["source"] for s in report["sources"]] == ["A", "C"]
    assert report["errors"] == ["B : panne"]


def test_fetch_crosschecked_sans_source():
    with pytest.raises(FetchError, match="aucune source"):
        fetch_crosschecked("XYZ", "1y", [Fake("D", covers=False)])


def test_tolerance_par_categorie():
    assert tolerance_for("CL=F") == 3.0
    assert tolerance_for("BTC-USD") == 1.0
    assert tolerance_for("INCONNU") == 0.5


def test_jour_en_cours_non_confirme_ignore():
    # La source B renvoie en plus la bougie du jour, incomplète : elle ne doit pas devenir le dernier cours
    df, report = consolidate({"A": frame([100, 101]), "B": frame([100, 101, 80])}, tolerance=1.0)
    assert len(df) == 2 and df["Close"].iloc[-1] == 101
    assert report["max_gap"] == 0
    assert {s["source"]: s["last_close"] for s in report["sources"]} == {"A": 101, "B": 101}


def test_source_prioritaire_en_avance_conservee():
    # A (prioritaire) a 2 jours de plus que B, publiée avec retard : ces jours sont gardés
    df, report = consolidate({"A": frame([100, 101, 102, 103]), "B": frame([100, 101])}, tolerance=1.0)
    assert len(df) == 4 and df["Close"].iloc[-1] == 103
    assert report["compared_days"] == 2
