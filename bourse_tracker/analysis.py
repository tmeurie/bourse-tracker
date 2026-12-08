"""Analyses avancées : signaux techniques, backtest de stratégies, bêta face à un indice,
saisonnalité et indicateurs de risque. Toutes les fonctions travaillent sur des séries pandas
et ne font aucun appel réseau (testables directement)."""

from __future__ import annotations

import math

import pandas as pd

from .indicators import TRADING_DAYS_PER_YEAR, bollinger, rsi

STRATEGIES = {
    "croisement": "Croisement des moyennes mobiles 20 / 50 jours",
    "rsi": "RSI : achat sous 30, vente au-dessus de 70",
    "bollinger": "Bollinger : achat sous la bande basse, vente à la moyenne",
}
FEES = 0.001  # 0,1 % par ordre


def _round(v, n=4):
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v), n)


# ---------------------------------------------------------------- Signaux

def detect_signals(close: pd.Series) -> list[dict]:
    """Croisements des moyennes mobiles 20 / 50 et sorties des bandes de Bollinger."""
    mm20, mm50 = close.rolling(20).mean(), close.rolling(50).mean()
    above = (mm20 > mm50).where(mm50.notna())
    bb = bollinger(close)
    out = []
    prev = None
    for date, a in above.items():
        if pd.isna(a):
            continue
        if prev is not None and a != prev:
            out.append({"date": date.strftime("%Y-%m-%d"), "type": "golden" if a else "death",
                        "label": "Croisement haussier (MM20 passe au-dessus de MM50)" if a
                        else "Croisement baissier (MM20 passe sous MM50)",
                        "price": _round(close[date])})
        prev = a
    up = (close > bb["Haute"]) & ~(close.shift(1) > bb["Haute"].shift(1))
    down = (close < bb["Basse"]) & ~(close.shift(1) < bb["Basse"].shift(1))
    for date in close.index[up.fillna(False)]:
        out.append({"date": date.strftime("%Y-%m-%d"), "type": "bb_up", "label": "Sortie par le haut des bandes de Bollinger",
                    "price": _round(close[date])})
    for date in close.index[down.fillna(False)]:
        out.append({"date": date.strftime("%Y-%m-%d"), "type": "bb_down", "label": "Sortie par le bas des bandes de Bollinger",
                    "price": _round(close[date])})
    return sorted(out, key=lambda s: s["date"])


# ---------------------------------------------------------------- Backtest

def _positions(close: pd.Series, strategy: str) -> pd.Series:
    """1 = investi, 0 = liquidités, décidé à la clôture (appliqué le lendemain)."""
    if strategy == "croisement":
        mm20, mm50 = close.rolling(20).mean(), close.rolling(50).mean()
        return (mm20 > mm50).astype(float).where(mm50.notna(), 0.0)
    if strategy in ("rsi", "bollinger"):
        if strategy == "rsi":
            r = rsi(close)
            enter, leave = r < 30, r > 70
        else:
            bb = bollinger(close)
            enter, leave = close < bb["Basse"], close > bb["Milieu"]
        pos, state = [], 0.0
        for e, l in zip(enter.fillna(False), leave.fillna(False)):
            if state == 0 and e:
                state = 1.0
            elif state == 1 and l:
                state = 0.0
            pos.append(state)
        return pd.Series(pos, index=close.index)
    raise ValueError(f"stratégie inconnue : {strategy}")


def max_drawdown_of(equity: pd.Series) -> float:
    return float((equity / equity.cummax() - 1).min() * 100)


def backtest(close: pd.Series, strategy: str, fees: float = FEES) -> dict:
    """Simule une stratégie (sans effet de levier ni vente à découvert) contre l'achat-conservation."""
    close = close.dropna()
    if len(close) < 60:
        raise ValueError("au moins 60 séances sont nécessaires pour un backtest")
    held = _positions(close, strategy).shift(1).fillna(0.0)  # pas de décision avec l'information du jour
    rets = close.pct_change().fillna(0.0)
    trades = held.diff().abs().fillna(held.iloc[0])
    strat = (1 + rets * held - trades * fees).cumprod()
    hold = (1 + rets).cumprod()

    # Résultat de chaque aller-retour
    results, entry = [], None
    for date, change in trades.items():
        if change and held[date] == 1:
            entry = close[date]
        elif change and held[date] == 0 and entry is not None:
            results.append(close[date] / entry - 1)
            entry = None
    if entry is not None:
        results.append(close.iloc[-1] / entry - 1)

    step = max(1, len(close) // 200)
    keep = list(range(0, len(close), step)) + ([len(close) - 1] if (len(close) - 1) % step else [])
    return {
        "strategy": strategy,
        "label": STRATEGIES[strategy],
        "return": _round((strat.iloc[-1] - 1) * 100, 2),
        "buy_hold": _round((hold.iloc[-1] - 1) * 100, 2),
        "max_drawdown": _round(max_drawdown_of(strat), 2),
        "buy_hold_drawdown": _round(max_drawdown_of(hold), 2),
        "trades": len(results),
        "win_rate": _round(sum(r > 0 for r in results) / len(results) * 100, 1) if results else None,
        "exposure": _round(held.mean() * 100, 1),
        "fees": fees * 100,
        "curve": {
            "dates": [close.index[i].strftime("%Y-%m-%d") for i in keep],
            "strategy": [_round(strat.iloc[i] * 100, 2) for i in keep],
            "buy_hold": [_round(hold.iloc[i] * 100, 2) for i in keep],
        },
    }


# ---------------------------------------------------------------- Indice de référence et risque

def benchmark_stats(close: pd.Series, bench: pd.Series) -> dict:
    """Bêta, corrélation et surperformance face à un indice, sur les séances communes."""
    df = pd.concat({"a": close, "b": bench}, axis=1).dropna()
    if len(df) < 20:
        raise ValueError("pas assez de séances communes avec l'indice")
    r = df.pct_change().dropna()
    var = r["b"].var()
    beta = r["a"].cov(r["b"]) / var if var else None
    perf_a = (df["a"].iloc[-1] / df["a"].iloc[0] - 1) * 100
    perf_b = (df["b"].iloc[-1] / df["b"].iloc[0] - 1) * 100
    return {"beta": _round(beta, 2), "correlation": _round(r["a"].corr(r["b"]), 2),
            "performance": _round(perf_a, 2), "benchmark_performance": _round(perf_b, 2),
            "outperformance": _round(perf_a - perf_b, 2), "days": len(df)}


def sharpe_ratio(returns: pd.Series, risk_free: float = 0.0) -> float | None:
    """Ratio de Sharpe annualisé à partir de rendements journaliers (taux sans risque annuel)."""
    r = returns.dropna() - risk_free / TRADING_DAYS_PER_YEAR
    if len(r) < 2 or r.std() < 1e-12:  # volatilité nulle (aux arrondis près)
        return None
    return float(r.mean() / r.std() * math.sqrt(TRADING_DAYS_PER_YEAR))


def portfolio_risk(closes: dict[str, pd.Series], weights: dict[str, float]) -> dict:
    """Volatilité, Sharpe et ratio de diversification d'un portefeuille à pondérations fixes."""
    df = pd.concat(closes, axis=1).dropna()
    if len(df) < 20:
        raise ValueError("pas assez de séances communes entre les positions")
    r = df.pct_change().dropna()
    total = sum(weights.get(c, 0) for c in r.columns)
    if total <= 0:
        raise ValueError("pondérations nulles")
    w = pd.Series({c: weights.get(c, 0) / total for c in r.columns})
    port = r.mul(w, axis=1).sum(axis=1)
    vol = port.std() * math.sqrt(TRADING_DAYS_PER_YEAR) * 100
    single = r.std() * math.sqrt(TRADING_DAYS_PER_YEAR) * 100
    return {"volatility": _round(vol, 2), "sharpe": _round(sharpe_ratio(port), 2),
            "diversification": _round((single * w).sum() / vol, 2) if vol else None,
            "days": len(r), "weights": {k: _round(v * 100, 1) for k, v in w.items()}}


# ---------------------------------------------------------------- Saisonnalité

MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]


def seasonality(close: pd.Series) -> dict:
    """Performance de chaque mois calendaire, par année, et sa moyenne."""
    close = close.dropna()
    monthly = close.groupby([close.index.year, close.index.month]).last()
    rets = monthly.pct_change() * 100
    first = close.groupby([close.index.year, close.index.month]).first()
    # Premier mois : performance depuis la première cotation disponible
    if len(rets):
        rets.iloc[0] = (monthly.iloc[0] / first.iloc[0] - 1) * 100
    years = sorted({y for y, _ in rets.index})
    table = {str(y): [_round(rets.get((y, m)), 2) for m in range(1, 13)] for y in years}
    average = []
    for m in range(1, 13):
        vals = [rets[(y, m)] for y in years if (y, m) in rets.index and not pd.isna(rets[(y, m)])]
        average.append({"mean": _round(sum(vals) / len(vals), 2) if vals else None,
                        "positive": _round(sum(v > 0 for v in vals) / len(vals) * 100, 0) if vals else None,
                        "years": len(vals)})
    return {"months": MONTHS, "years": [str(y) for y in years], "table": table, "average": average}
