"""Tests des analyses avancées, des événements et du résumé quotidien (sans réseau)."""

import math

import pandas as pd
import pytest

from bourse_tracker import analysis
from bourse_tracker.events import fetch_events
from bourse_tracker.summary import build_summary


def series(values, start="2024-01-01", freq="B"):
    return pd.Series([float(v) for v in values], index=pd.date_range(start, periods=len(values), freq=freq))


def wave(n=300):
    return series([100 + 20 * math.sin(i / 15) + i * 0.05 for i in range(n)])


# ---------- Signaux ----------

def test_signaux_croisements_alternes():
    sig = analysis.detect_signals(wave())
    crosses = [s for s in sig if s["type"] in ("golden", "death")]
    assert len(crosses) >= 3
    assert all(a["type"] != b["type"] for a, b in zip(crosses, crosses[1:]))  # alternance haussier / baissier
    assert sig == sorted(sig, key=lambda s: s["date"])


def test_signal_bollinger_sur_un_saut():
    s = series([100.0] * 40 + [100.5, 99.5] * 5 + [130.0])
    assert analysis.detect_signals(s)[-1]["type"] == "bb_up"


# ---------- Backtest ----------

def test_backtest_sans_regard_vers_le_futur():
    # Hausse régulière : la stratégie de croisement entre après la 50e séance, donc gagne moins que le marché
    s = series([100 * 1.002 ** i for i in range(200)])
    r = analysis.backtest(s, "croisement")
    assert r["trades"] == 1 and r["win_rate"] == 100.0
    assert 0 < r["return"] < r["buy_hold"]
    assert r["curve"]["strategy"][0] == 100 and len(r["curve"]["dates"]) == len(r["curve"]["buy_hold"])


@pytest.mark.parametrize("name", list(analysis.STRATEGIES))
def test_backtest_toutes_strategies(name):
    r = analysis.backtest(wave(), name)
    assert r["strategy"] == name and 0 <= r["exposure"] <= 100
    assert r["max_drawdown"] <= 0


def test_backtest_trop_court():
    with pytest.raises(ValueError):
        analysis.backtest(series(range(30)), "rsi")


# ---------- Indice, risque, saisonnalité ----------

def test_beta_d_un_actif_deux_fois_plus_volatil():
    b = wave()
    a = b.pct_change().fillna(0).mul(2).add(1).cumprod() * 50
    st = analysis.benchmark_stats(a, b)
    assert st["beta"] == pytest.approx(2.0, abs=0.01) and st["correlation"] == pytest.approx(1.0, abs=0.01)


def test_risque_portefeuille_diversifie():
    a = wave()
    b = series([100 - 20 * math.sin(i / 15) for i in range(300)])  # évolue à l'inverse de a
    r = analysis.portfolio_risk({"A": a, "B": b}, {"A": 1, "B": 1})
    assert r["weights"] == {"A": 50.0, "B": 50.0}
    assert r["diversification"] > 2  # les variations se compensent
    with pytest.raises(ValueError):
        analysis.portfolio_risk({"A": a}, {"A": 0})


def test_sharpe():
    assert analysis.sharpe_ratio(pd.Series([0.01] * 10)) is None  # volatilité nulle
    assert analysis.sharpe_ratio(pd.Series([0.01, -0.005] * 50)) > 0


def test_saisonnalite():
    s = series([100 * 1.001 ** i for i in range(800)], start="2023-01-02")
    res = analysis.seasonality(s)
    assert res["years"][0] == "2023" and len(res["months"]) == 12
    assert all(v > 0 for v in res["table"]["2024"] if v is not None)
    assert res["average"][0]["positive"] == 100 and res["average"][0]["years"] >= 2


# ---------- Événements (Yahoo simulé) ----------

class FakeTicker:
    def __init__(self, symbol):
        self.symbol = symbol
        self.calendar = {"Earnings Date": [pd.Timestamp("2027-01-28").date()], "Ex-Dividend Date": pd.Timestamp("2026-11-10").date()}
        self.dividends = pd.Series([0.25, 0.26], index=pd.to_datetime(["2026-05-10", "2026-08-10"]))

    @property
    def news(self):
        return [{"content": {"title": "Résultats record", "pubDate": "2026-12-01T10:00:00Z",
                             "provider": {"displayName": "Agence"}, "canonicalUrl": {"url": "https://exemple.fr/a"}}},
                {"title": "Ancien format", "providerPublishTime": 1764583200, "publisher": "Autre", "link": "javascript:alert(1)"}]


def test_evenements():
    ev = fetch_events("CL=F", ticker_factory=FakeTicker)
    assert [e["label"] for e in ev["calendar"]] == ["Détachement du dividende", "Publication des résultats"]
    assert ev["dividends"][0] == {"date": "2026-08-10", "amount": 0.26}
    assert ev["news"][0]["url"] == "https://exemple.fr/a" and ev["news"][0]["publisher"] == "Agence"
    assert ev["news"][1]["url"] is None  # lien non https écarté
    assert ev["errors"] == []


def test_evenements_partiels():
    class Broken(FakeTicker):
        @property
        def news(self):
            raise RuntimeError("format inconnu")
    ev = fetch_events("AAPL", ticker_factory=Broken)
    assert ev["errors"] == ["news"] and ev["calendar"]


# ---------- Résumé ----------

def test_resume_markdown():
    def df(values):
        return pd.DataFrame({"Close": values}, index=pd.date_range("2026-01-01", periods=len(values), freq="B"))
    md = build_summary({"MC.PA": df([100, 110]), "BTC-USD": df([100, 95])}, today=pd.Timestamp("2026-12-08").date())
    assert md.startswith("# Résumé des marchés du 08/12/2026")
    assert "| LVMH (MC.PA) | 110,00 | +10,00 % |" in md
    assert "Plus forte hausse : **LVMH**" in md and "Plus forte baisse : **Bitcoin**" in md
