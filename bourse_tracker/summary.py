"""Résumé quotidien en Markdown : plus fortes hausses et baisses, signaux techniques du jour.

Usage : ``python -m bourse_tracker.summary AAPL MC.PA BTC-USD -o claude/resume.md``
(à planifier chaque soir avec le Planificateur de tâches Windows, par exemple).
"""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import date
from pathlib import Path

import pandas as pd

from . import catalogue
from .analysis import detect_signals
from .config import load_env

FR = lambda v: f"{v:+.2f} %".replace(".", ",").replace("-", "−")  # noqa: E731


def build_summary(prices: dict[str, pd.DataFrame], today: date | None = None, recent_days: int = 3) -> str:
    """Construit le résumé à partir des cours (au moins deux séances par actif)."""
    today = today or date.today()
    rows = []
    for ticker, df in prices.items():
        close = df["Close"].dropna()
        if len(close) < 2:
            continue
        inst = catalogue.get(ticker)
        rows.append({"ticker": ticker, "name": inst.name if inst else ticker, "last": close.iloc[-1],
                     "day": (close.iloc[-1] / close.iloc[-2] - 1) * 100, "date": close.index[-1],
                     "signals": [s for s in detect_signals(close)
                                 if pd.Timestamp(s["date"]) >= close.index[-1] - pd.Timedelta(days=recent_days)]})
    lines = [f"# Résumé des marchés du {today.strftime('%d/%m/%Y')}", ""]
    if not rows:
        return "\n".join(lines + ["Aucune donnée disponible."]) + "\n"
    rows.sort(key=lambda r: r["day"], reverse=True)
    lines += ["## Variations du jour", "", "| Actif | Dernier cours | Variation |", "|---|---:|---:|"]
    for r in rows:
        price = f"{r['last']:,.2f}".replace(",", " ").replace(".", ",")
        lines.append(f"| {r['name']} ({r['ticker']}) | {price} | {FR(r['day'])} |")
    best, worst = rows[0], rows[-1]
    lines += ["", f"Plus forte hausse : **{best['name']}** ({FR(best['day'])}). "
                  f"Plus forte baisse : **{worst['name']}** ({FR(worst['day'])}).", ""]
    signals = [(r, s) for r in rows for s in r["signals"]]
    lines += ["## Signaux techniques récents", ""]
    lines += [f"- {r['name']} ({r['ticker']}), {s['date']} : {s['label']}" for r, s in signals] or ["Aucun signal sur les derniers jours."]
    lines += ["", "_Généré par Bourse Tracker. Ces informations ne constituent pas un conseil en investissement._"]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    from .cli import DEFAULT_TICKERS, setup_logging
    from .fetch import fetch_many
    from .sources import get_sources

    parser = argparse.ArgumentParser(prog="bourse-tracker-summary", description="Résumé quotidien des marchés en Markdown.")
    parser.add_argument("tickers", nargs="*", default=DEFAULT_TICKERS)
    parser.add_argument("-o", "--output", help="Fichier Markdown de sortie (sinon affichage à l'écran)")
    parser.add_argument("-s", "--source", default="yahoo", help="Sources séparées par des virgules (défaut : yahoo)")
    args = parser.parse_args(argv)
    setup_logging(False)
    load_env()
    prices = fetch_many([t.upper() for t in args.tickers], "3mo", get_sources(args.source.split(",")))
    text = build_summary(prices)
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(text, encoding="utf-8")
        logging.info("Résumé écrit dans %s", args.output)
    else:
        sys.stdout.write(text)
    return 0 if prices else 1


if __name__ == "__main__":
    raise SystemExit(main())
