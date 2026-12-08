"""Événements d'un actif : prochains résultats, dividendes et actualités (Yahoo Finance via yfinance).

Ces données sont « au mieux » : Yahoo ne les fournit pas pour tous les actifs (indices,
devises, matières premières) et leur format évolue. Chaque bloc est donc isolé : une
erreur sur l'un n'empêche pas les autres.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timezone

import pandas as pd

from . import catalogue

logger = logging.getLogger(__name__)


def _iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc).strftime("%Y-%m-%d")
    if isinstance(value, (datetime, date, pd.Timestamp)):
        return pd.Timestamp(value).strftime("%Y-%m-%d")
    try:
        return pd.Timestamp(str(value)).strftime("%Y-%m-%d")
    except (ValueError, TypeError):
        return None


def _calendar(t) -> list[dict]:
    cal = t.calendar or {}
    if isinstance(cal, pd.DataFrame):  # anciennes versions de yfinance
        cal = {k: list(v.values) for k, v in cal.to_dict(orient="series").items()}
    out = []
    labels = {"Earnings Date": "Publication des résultats", "Ex-Dividend Date": "Détachement du dividende",
              "Dividend Date": "Versement du dividende"}
    for key, label in labels.items():
        values = cal.get(key)
        for v in values if isinstance(values, (list, tuple)) else [values]:
            d = _iso(v)
            if d:
                out.append({"date": d, "label": label})
    return sorted({(e["date"], e["label"]): e for e in out}.values(), key=lambda e: e["date"])


def _dividends(t, limit: int = 8) -> list[dict]:
    div = t.dividends
    if div is None or len(div) == 0:
        return []
    div = div.tail(limit)
    return [{"date": _iso(d), "amount": round(float(v), 4)} for d, v in div.items()][::-1]


def _news(t, limit: int = 8) -> list[dict]:
    out = []
    for item in (t.news or [])[:limit]:
        c = item.get("content", item)  # format récent : données dans "content"
        url = (c.get("canonicalUrl") or {}).get("url") if isinstance(c.get("canonicalUrl"), dict) else c.get("link")
        provider = c.get("provider")
        out.append({
            "title": c.get("title"),
            "date": _iso(c.get("pubDate") or c.get("providerPublishTime")),
            "publisher": provider.get("displayName") if isinstance(provider, dict) else c.get("publisher"),
            "url": url if isinstance(url, str) and url.startswith("https://") else None,
        })
    return [n for n in out if n["title"]]


def fetch_events(ticker: str, ticker_factory=None) -> dict:
    """Calendrier, dividendes et actualités d'un actif. ``ticker_factory`` sert aux tests."""
    if ticker_factory is None:
        import yfinance as yf
        ticker_factory = yf.Ticker
    instrument = catalogue.get(ticker)
    symbol = instrument.symbol("yahoo") if instrument else ticker
    t = ticker_factory(symbol)
    result = {"ticker": ticker, "source": "Yahoo Finance", "calendar": [], "dividends": [], "news": [], "errors": []}
    for key, func in (("calendar", _calendar), ("dividends", _dividends), ("news", _news)):
        try:
            result[key] = func(t)
        except Exception as exc:  # donnée absente ou format inattendu
            logger.info("%s : %s indisponible (%s)", ticker, key, exc)
            result["errors"].append(key)
    return result
