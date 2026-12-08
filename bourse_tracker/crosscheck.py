"""Croisement des sources : on récupère le même actif chez plusieurs fournisseurs,
on compare leurs cours jour par jour et on retient la médiane comme cours consolidé.
"""

from __future__ import annotations

import logging

import pandas as pd

from . import catalogue
from .sources import DataSource, FetchError

logger = logging.getLogger(__name__)

# Écart toléré entre une source et la médiane, en % (les futures diffèrent du prix au comptant)
TOLERANCE = {"Matières premières": 3.0, "Cryptomonnaies": 1.0, "Indices": 0.5, "Devises": 0.5}
DEFAULT_TOLERANCE = 0.5
MIN_SOURCES = 3


def tolerance_for(ticker: str) -> float:
    instrument = catalogue.get(ticker)
    return TOLERANCE.get(instrument.category, DEFAULT_TOLERANCE) if instrument else DEFAULT_TOLERANCE


def fetch_all(ticker: str, period: str, sources: list[DataSource]) -> tuple[dict[str, pd.DataFrame], list[str]]:
    """Interroge toutes les sources qui couvrent ce ticker. Retourne (données par source, erreurs)."""
    frames, errors = {}, []
    for source in sources:
        symbol = source.resolve(ticker)
        if symbol is None:
            continue
        if not source.available:
            logger.debug("%s : %s ignorée (clé API non configurée)", ticker, source.label)
            continue
        try:
            logger.info("Croisement : %s chez %s (%s)", ticker, source.label, symbol)
            frames[source.label] = source.fetch(symbol, period)
        except Exception as exc:
            logger.warning("%s : échec avec %s (%s)", ticker, source.label, exc)
            errors.append(f"{source.label} : {exc}")
    return frames, errors


def consolidate(frames: dict[str, pd.DataFrame], tolerance: float = DEFAULT_TOLERANCE) -> tuple[pd.DataFrame, dict]:
    """Fusionne les séries : cours de clôture = médiane des sources, plus un rapport d'écarts."""
    if not frames:
        raise FetchError("aucune source disponible")
    labels = list(frames)
    closes = pd.concat({label: frames[label]["Close"] for label in labels}, axis=1).sort_index()
    if len(labels) >= 2:
        # Après le dernier jour recoupé, on ne garde que les jours fournis par la source
        # prioritaire : une source secondaire seule (ex. bougie du jour encore en cours)
        # ne doit pas fixer le dernier cours, mais une source secondaire en retard
        # (ex. FRED, publié avec quelques jours de décalage) ne doit pas le figer non plus.
        confirmed = closes.notna().sum(axis=1) >= 2
        if confirmed.any():
            tail = closes.index > confirmed[confirmed].index[-1]
            closes = closes[~tail | closes[labels[0]].notna()]
    median = closes.median(axis=1, skipna=True)
    gaps = closes.div(median, axis=0).sub(1).abs().mul(100)  # écart de chaque source à la médiane, en %
    compared = closes.notna().sum(axis=1) >= 2               # jours couverts par au moins 2 sources

    per_source = []
    for label in labels:
        g = gaps.loc[compared, label].dropna()
        last = closes[label].dropna()
        per_source.append({
            "source": label,
            "days": int(frames[label].shape[0]),
            "last_date": last.index[-1].strftime("%Y-%m-%d"),
            "last_close": round(float(last.iloc[-1]), 4),
            "mean_gap": round(float(g.mean()), 4) if len(g) else None,
            "max_gap": round(float(g.max()), 4) if len(g) else None,
        })

    day_gap = gaps.loc[compared].max(axis=1)
    divergent = int((day_gap > tolerance).sum())
    n_compared = int(compared.sum())
    if len(labels) < 2 or n_compared == 0:
        status = "unique"
    elif divergent == 0 or divergent / n_compared < 0.05:
        status = "concordant"
    else:
        status = "ecarts"

    report = {
        "sources": per_source,
        "n_sources": len(labels),
        "compared_days": n_compared,
        "divergent_days": divergent,
        "mean_gap": round(float(day_gap.mean()), 4) if n_compared else None,
        "max_gap": round(float(day_gap.max()), 4) if n_compared else None,
        "tolerance": tolerance,
        "status": status,
        # Écart de chaque source avec la médiane, jour par jour (fiabilité dans le temps)
        "gap_series": {
            "dates": [d.strftime("%Y-%m-%d") for d in gaps.index[compared]],
            "gaps": {label: [None if pd.isna(v) else round(float(v), 3) for v in gaps.loc[compared, label]]
                     for label in labels},
        },
    }

    # Ouverture, plus haut, plus bas et volume : source prioritaire ; clôture : médiane
    primary = frames[labels[0]].reindex(median.index)
    df = primary.copy()
    df["Close"] = median
    for col in ("Open", "High", "Low"):
        df[col] = df[col].fillna(df["Close"])
    df["Volume"] = df["Volume"].fillna(0)
    df.index.name = "Date"
    df.attrs["source"] = labels[0] if len(labels) == 1 else f"Consolidé ({len(labels)} sources)"
    df.attrs["crosscheck"] = report
    return df, report


def fetch_crosschecked(ticker: str, period: str, sources: list[DataSource]) -> pd.DataFrame:
    """Récupère un actif chez toutes les sources possibles et renvoie le cours consolidé."""
    frames, errors = fetch_all(ticker, period, sources)
    if not frames:
        detail = " ; ".join(errors) if errors else "aucune source ne couvre ce ticker"
        raise FetchError(f"Aucune donnée pour '{ticker}' ({detail})")
    df, report = consolidate(frames, tolerance_for(ticker))
    report["errors"] = errors
    if report["n_sources"] < MIN_SOURCES:
        logger.warning("%s : seulement %d source(s) sur les %d recommandées", ticker, report["n_sources"], MIN_SOURCES)
    logger.info("%s : %d source(s), écart moyen %s %%, %d jour(s) hors tolérance", ticker, report["n_sources"],
                report["mean_gap"], report["divergent_days"])
    return df
