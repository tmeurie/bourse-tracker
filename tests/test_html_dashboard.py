"""Tests du tableau de bord HTML interactif (données simulées, sans réseau)."""

import json
import re

import pandas as pd
import pytest

from bourse_tracker import cli
from bourse_tracker.html_dashboard import PLACEHOLDER, build_dashboard, dashboard_data


def make_prices(n=60, start=100.0):
    idx = pd.date_range("2025-01-01", periods=n, freq="B", name="Date")
    values = [start + i for i in range(n)]
    return pd.DataFrame(
        {"Open": values, "High": values, "Low": values, "Close": values, "Volume": 1000},
        index=idx,
    )


def extract_data(html: str) -> dict:
    match = re.search(r'<script id="data" type="application/json">(.*?)</script>', html, re.S)
    return json.loads(match.group(1))


def test_dashboard_data_structure():
    data = dashboard_data({"AAA": make_prices()}, period="6mo")
    assert data["period"] == "6mo"
    asset = data["tickers"][0]
    assert asset["ticker"] == "AAA"
    assert asset["dates"][0] == "2025-01-01"
    assert len(asset["dates"]) == len(asset["close"]) == len(asset["mm50"]) == 60
    # Les moyennes mobiles n'existent pas encore au début : NaN devient null
    assert asset["mm20"][0] is None and asset["mm20"][19] is not None
    assert asset["mm50"][48] is None and asset["mm50"][49] is not None
    assert asset["trend"] == "HAUSSIER"


def test_build_dashboard_ecrit_un_html_autonome(tmp_path):
    out = build_dashboard({"AAA": make_prices(), "BBB": make_prices(start=50)}, tmp_path / "sub" / "tb.html")
    html = out.read_text(encoding="utf-8")
    assert PLACEHOLDER not in html
    assert "<script src" not in html  # aucune ressource externe
    data = extract_data(html)
    assert [a["ticker"] for a in data["tickers"]] == ["AAA", "BBB"]


def test_build_dashboard_echappe_les_balises(tmp_path):
    out = build_dashboard({"</script><b>": make_prices()}, tmp_path / "tb.html")
    html = out.read_text(encoding="utf-8")
    assert "</script><b>" not in html
    assert extract_data(html)["tickers"][0]["ticker"] == "</script><b>"


def test_build_dashboard_sans_donnees(tmp_path):
    with pytest.raises(ValueError):
        build_dashboard({}, tmp_path / "tb.html")


def test_cli_option_html(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "fetch_many", lambda tickers, period, sources=None: {"AAA": make_prices()})
    monkeypatch.setattr(cli, "setup_logging", lambda *args: None)
    xlsx = tmp_path / "rapport.xlsx"

    assert cli.main(["AAA", "-o", str(xlsx), "--html"]) == 0
    assert (tmp_path / "rapport.html").exists()  # même nom que le rapport Excel

    custom = tmp_path / "autre" / "tableau.html"
    assert cli.main(["AAA", "-o", str(xlsx), "--html", str(custom)]) == 0
    assert custom.exists()
