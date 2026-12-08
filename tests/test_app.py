"""Tests de l'application web : routage, validation, cache, export et serveur HTTP réel (sans réseau)."""

import json
import threading
import urllib.error
import urllib.request

import pandas as pd
import pytest

from bourse_tracker.app import MAX_TICKERS, ApiError, App, MarketService, create_server, parse_query
from bourse_tracker.sources import FetchError


def make_prices(n=60, start=100.0, source="Test"):
    idx = pd.date_range("2025-01-01", periods=n, freq="B", name="Date")
    values = [start + i for i in range(n)]
    df = pd.DataFrame({"Open": values, "High": values, "Low": values, "Close": values, "Volume": 1000}, index=idx)
    df.attrs["source"] = source
    return df


class Recorder:
    """Faux fournisseur de cours : compte les appels, échoue pour le ticker BAD."""

    def __init__(self):
        self.calls = []

    def __call__(self, ticker, period, sources):
        self.calls.append((ticker, period, [s.name for s in sources]))
        if ticker == "BAD":
            raise FetchError("ticker inconnu")
        return make_prices()


@pytest.fixture
def app():
    fetcher, crosschecker = Recorder(), Recorder()
    application = App(MarketService(fetcher=fetcher, crosschecker=crosschecker))
    application.fetcher, application.crosschecker = fetcher, crosschecker
    return application


def get_json(app, path, **params):
    status, ctype, body, _ = app.handle(path, {k: [v] for k, v in params.items()})
    assert ctype.startswith("application/json")
    return status, json.loads(body)


def test_config(app):
    status, cfg = get_json(app, "/api/config")
    assert status == 200
    assert "Matières premières" in cfg["categories"]
    assert any(i["id"] == "BTC-USD" and "kraken" in i["sources"] for i in cfg["instruments"])
    assert {s["name"] for s in cfg["sources"]} >= {"yahoo", "coinbase", "kraken", "bitstamp", "fred"}
    assert len(cfg["watchlist"]) <= cfg["max_tickers"]


def test_prices_avec_erreur_partielle(app):
    status, res = get_json(app, "/api/prices", tickers="aapl,BAD", period="6mo", sources="yahoo,fred")
    assert status == 200
    assert [a["ticker"] for a in res["assets"]] == ["AAPL"]
    assert res["assets"][0]["name"] == "Apple" and res["assets"][0]["source"] == "Test"
    assert "ticker inconnu" in res["errors"]["BAD"]
    assert ("AAPL", "6mo", ["yahoo", "fred"]) in app.fetcher.calls


def test_prices_croisement_et_cache(app):
    for _ in range(2):
        get_json(app, "/api/prices", tickers="BTC-USD", sources="yahoo,kraken", cross="1")
    assert len(app.crosschecker.calls) == 1  # 2e appel servi par le cache
    assert app.fetcher.calls == []


@pytest.mark.parametrize("params, message", [
    ({}, "au moins un actif"),
    ({"tickers": ",".join(f"T{i}" for i in range(MAX_TICKERS + 1))}, "maximum"),
    ({"tickers": "AAPL;DROP"}, "invalide"),
    ({"tickers": "AAPL", "period": "10y"}, "Période"),
    ({"tickers": "AAPL", "sources": "yahoo,bloomberg"}, "Source inconnue"),
])
def test_validation(params, message):
    with pytest.raises(ApiError, match=message):
        parse_query({k: [v] for k, v in params.items()})


def test_export_excel(app):
    status, ctype, body, headers = app.handle("/api/report.xlsx", {"tickers": ["AAPL,MSFT"]})
    assert status == 200 and ctype.endswith("sheet")
    assert body[:2] == b"PK"  # un fichier .xlsx est une archive zip
    assert "attachment" in headers["Content-Disposition"]


def test_pages_statiques_et_404(app):
    status, ctype, body, _ = app.handle("/", {})
    assert status == 200 and b"/static/app.js" in body
    for path in ("/static/app.js", "/static/charts.js", "/static/base.css"):
        assert app.handle(path, {})[0] == 200
    assert app.handle("/../secret", {})[0] == 404


def test_serveur_http(app):
    server = create_server("127.0.0.1", 0, app)  # port libre choisi par le système
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with urllib.request.urlopen(f"{base}/api/prices?tickers=AAPL") as res:
            assert res.status == 200
            assert res.headers["X-Content-Type-Options"] == "nosniff"
            assert json.load(res)["assets"][0]["ticker"] == "AAPL"
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(f"{base}/api/prices?tickers=")
        assert err.value.code == 400
        assert "au moins un actif" in json.load(err.value)["error"]
    finally:
        server.shutdown()
        server.server_close()


def test_export_csv(app):
    status, ctype, body, headers = app.handle("/api/prices.csv", {"tickers": ["AAPL,MSFT"], "period": ["6mo"]})
    assert status == 200 and ctype.startswith("text/csv")
    lines = body.decode("utf-8-sig").splitlines()
    assert lines[0] == "Date,Ticker,Open,High,Low,Close,Volume"
    assert len(lines) == 1 + 2 * 60 and lines[1].split(",")[1] == "AAPL"
    assert "attachment" in headers["Content-Disposition"]


def test_prices_contient_ohlcv_et_indicateurs(app):
    _, res = get_json(app, "/api/prices", tickers="AAPL")
    a = res["assets"][0]
    for key in ("open", "high", "low", "volume", "rsi", "macd", "macd_signal", "macd_hist", "bb_up", "bb_low"):
        assert len(a[key]) == len(a["dates"]), key
    assert a["volume"][0] == 1000 and a["rsi"][0] is None


def test_fraicheur_des_donnees():
    fetcher = Recorder()
    service = MarketService(fetcher=fetcher, ttl=600)
    service.prices("AAPL", "1y", ["yahoo"], False)
    service.prices("AAPL", "1y", ["yahoo"], False)                  # servi par le cache
    service.prices("AAPL", "1y", ["yahoo"], False, max_age=1e-9)    # cache jugé trop ancien
    assert len(fetcher.calls) == 2


def test_maxage_invalide(app):
    with pytest.raises(ApiError, match="maxage"):
        app.handle("/api/prices", {"tickers": ["AAPL"], "maxage": ["bientôt"]})


def test_routes_analyse(app):
    app.events_fetcher = lambda t: {"ticker": t, "calendar": [], "dividends": [], "news": [], "errors": []}
    _, res = get_json(app, "/api/analysis", ticker="AAPL", benchmark="^GSPC")
    assert [b["strategy"] for b in res["backtests"]] == ["croisement", "rsi", "bollinger"]
    assert res["benchmark"]["ticker"] == "^GSPC" and res["benchmark"]["beta"] == pytest.approx(1, abs=0.01)
    _, fx = get_json(app, "/api/fx", currencies="USD,EUR")
    assert fx["rates"]["EUR"] == 1.0 and fx["rates"]["USD"] > 0
    _, ev = get_json(app, "/api/events", ticker="AAPL")
    assert ev["ticker"] == "AAPL"
    _, risk = get_json(app, "/api/risk", tickers="AAPL,MSFT", weights="1,3")
    assert risk["weights"] == {"AAPL": 25.0, "MSFT": 75.0}
    status, ctype, body, _ = app.handle("/api/summary", {"tickers": ["AAPL"]})
    assert ctype.startswith("text/markdown") and body.decode().startswith("# Résumé")
    with pytest.raises(ApiError):
        app.handle("/api/fx", {"currencies": ["dollars"]})
    with pytest.raises(ApiError):
        app.handle("/api/risk", {"tickers": ["AAPL"], "weights": ["1,2"]})


def test_fichiers_pwa(app):
    for path in ("/manifest.webmanifest", "/sw.js", "/icon.svg"):
        assert app.handle(path, {})[0] == 200
