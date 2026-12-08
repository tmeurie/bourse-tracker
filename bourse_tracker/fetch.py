"""Récupération des cours de bourse, avec repli automatique entre plusieurs sources."""

from __future__ import annotations

import logging

import pandas as pd

from .sources import DataSource, FetchError, YahooSource

logger = logging.getLogger(__name__)

__all__ = ["FetchError", "fetch_prices", "fetch_many"]


def fetch_prices(ticker: str, period: str = "1y", sources: list[DataSource] | None = None) -> pd.DataFrame:
    """Télécharge l'historique journalier d'un ticker.

    Les sources sont essayées dans l'ordre ; la première qui répond est retenue
    et son nom est conservé dans ``df.attrs["source"]``. Retourne un DataFrame
    indexé par date avec les colonnes Open, High, Low, Close, Volume.
    """
    sources = sources or [YahooSource()]
    errors = []
    for source in sources:
        if not source.supports(ticker):
            logger.debug("%s : source %s non applicable", ticker, source.label)
            continue
        logger.info("Téléchargement de %s sur %s (%s)", ticker, period, source.label)
        try:
            df = source.fetch(ticker, period)
        except Exception as exc:  # réseau, ticker inconnu, quota, etc.
            logger.warning("%s : échec avec %s (%s)", ticker, source.label, exc)
            errors.append(f"{source.label} : {exc}")
            continue
        df.attrs["source"] = source.label
        return df

    detail = " ; ".join(errors) if errors else "aucune source applicable"
    raise FetchError(f"Aucune donnée pour '{ticker}' ({detail})")


def fetch_many(
    tickers: list[str], period: str = "1y", sources: list[DataSource] | None = None
) -> dict[str, pd.DataFrame]:
    """Télécharge plusieurs tickers. Les tickers en erreur sont ignorés (avec un log)."""
    results: dict[str, pd.DataFrame] = {}
    for ticker in tickers:
        try:
            results[ticker] = fetch_prices(ticker, period, sources)
        except Exception as exc:
            logger.error("Échec pour %s : %s", ticker, exc)
    return results
