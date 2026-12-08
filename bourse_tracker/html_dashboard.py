"""Tableau de bord HTML interactif : un fichier autonome, sans dépendance supplémentaire.

Les données sont intégrées en JSON dans le gabarit ``templates/dashboard.html`` ;
les styles et la bibliothèque de graphiques (partagés avec l'application web)
y sont copiés pour que le fichier s'ouvre sans serveur ni connexion.
"""

from __future__ import annotations

import json
import math
from datetime import date
from pathlib import Path

import pandas as pd

from . import catalogue
from .indicators import add_indicators, bollinger, macd, rsi, trend_signal

TEMPLATES = Path(__file__).parent / "templates"
TEMPLATE = TEMPLATES / "dashboard.html"
PLACEHOLDER = "/*__DATA__*/"


def _clean(values) -> list:
    """Convertit une série en liste JSON : NaN -> None, arrondi à 4 décimales."""
    out = []
    for v in values:
        if v is None or (isinstance(v, float) and math.isnan(v)):
            out.append(None)
        else:
            out.append(round(float(v), 4))
    return out


def asset_data(ticker: str, raw: pd.DataFrame) -> dict:
    """Données d'un actif pour l'affichage : cours, moyennes mobiles, tendance, source."""
    df = add_indicators(raw)
    bb, md = bollinger(df["Close"]), macd(df["Close"])
    instrument = catalogue.get(ticker)
    return {
        "ticker": ticker,
        "name": instrument.name if instrument else ticker,
        "category": instrument.category if instrument else "Autres",
        "currency": instrument.currency if instrument else "",
        "note": instrument.note if instrument else "",
        "crosscheck": raw.attrs.get("crosscheck"),
        "dates": [d.strftime("%Y-%m-%d") for d in df.index],
        "open": _clean(df["Open"]),
        "high": _clean(df["High"]),
        "low": _clean(df["Low"]),
        "close": _clean(df["Close"]),
        "volume": [None if pd.isna(v) else int(v) for v in df["Volume"]],
        "mm20": _clean(df["MM20"]),
        "mm50": _clean(df["MM50"]),
        "bb_up": _clean(bb["Haute"]),
        "bb_low": _clean(bb["Basse"]),
        "rsi": _clean(rsi(df["Close"])),
        "macd": _clean(md["MACD"]),
        "macd_signal": _clean(md["Signal"]),
        "macd_hist": _clean(md["Histogramme"]),
        "trend": trend_signal(df),
        "source": raw.attrs.get("source", "Yahoo Finance"),
    }


def dashboard_data(prices: dict[str, pd.DataFrame], period: str = "1y") -> dict:
    """Prépare les données du tableau de bord pour tous les actifs."""
    return {
        "generated": date.today().isoformat(),
        "period": period,
        "tickers": [asset_data(ticker, raw) for ticker, raw in prices.items()],
    }


def safe_json(data) -> str:
    """JSON intégrable dans une balise <script> (une valeur ne peut pas la fermer)."""
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


def build_dashboard(prices: dict[str, pd.DataFrame], output: str | Path, period: str = "1y") -> Path:
    """Écrit le tableau de bord HTML et retourne son chemin."""
    if not prices:
        raise ValueError("Aucune donnée à afficher")

    html = TEMPLATE.read_text(encoding="utf-8")
    html = html.replace("/*__CSS__*/", (TEMPLATES / "base.css").read_text(encoding="utf-8"))
    html = html.replace("/*__CHARTS__*/", (TEMPLATES / "charts.js").read_text(encoding="utf-8"))
    html = html.replace(PLACEHOLDER, safe_json(dashboard_data(prices, period)))

    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(html, encoding="utf-8")
    return output
