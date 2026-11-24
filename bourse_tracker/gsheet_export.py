"""Export du rapport vers Google Sheets (via un compte de service Google Cloud)."""

from __future__ import annotations

import logging
import math
from datetime import date, datetime

import pandas as pd

from .indicators import add_indicators, summarize

logger = logging.getLogger(__name__)

SUMMARY_TITLE = "Synthèse"
HEADER_FORMAT = {
    "backgroundColor": {"red": 0.12, "green": 0.31, "blue": 0.47},
    "textFormat": {"bold": True, "foregroundColor": {"red": 1, "green": 1, "blue": 1}},
    "horizontalAlignment": "CENTER",
}


def _cell(value):
    """Convertit une valeur Python/pandas en valeur acceptée par l'API Sheets."""
    if value is None:
        return ""
    if isinstance(value, (pd.Timestamp, datetime, date)):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, float) and math.isnan(value):
        return ""
    if hasattr(value, "item"):  # types numpy -> types Python
        value = value.item()
        if isinstance(value, float) and math.isnan(value):
            return ""
    if isinstance(value, float):
        return round(value, 4)
    return value


def dataframe_to_rows(df: pd.DataFrame) -> list[list]:
    """Transforme un DataFrame (index Date inclus) en lignes pour Sheets."""
    data = df.reset_index()
    rows = [list(data.columns)]
    rows += [[_cell(v) for v in record] for record in data.itertuples(index=False)]
    return rows


def summary_to_rows(summaries: list[dict]) -> list[list]:
    headers = list(summaries[0].keys())
    return [headers] + [[_cell(s[h]) for h in headers] for s in summaries]


def _open_spreadsheet(client, target: str):
    """Ouvre un classeur à partir de son URL, de son identifiant ou de son nom."""
    if target.startswith("http"):
        return client.open_by_url(target)
    if " " not in target and len(target) >= 30:
        return client.open_by_key(target)
    return client.open(target)


def _write_worksheet(spreadsheet, title: str, rows: list[list]) -> None:
    n_rows, n_cols = len(rows), len(rows[0])
    try:
        ws = spreadsheet.worksheet(title)
        ws.clear()
        ws.resize(rows=n_rows, cols=n_cols)
    except Exception:  # feuille inexistante
        ws = spreadsheet.add_worksheet(title=title, rows=n_rows, cols=n_cols)
    ws.update(rows, "A1", value_input_option="USER_ENTERED")
    ws.format("1:1", HEADER_FORMAT)
    ws.freeze(rows=1)


def export_to_gsheet(
    prices: dict[str, pd.DataFrame],
    spreadsheet: str,
    credentials: str | None = None,
    client=None,
) -> str:
    """Écrit la synthèse et une feuille par ticker dans un Google Sheet.

    `spreadsheet` : URL, identifiant ou nom du classeur. Il doit être partagé
    (en éditeur) avec l'adresse e-mail du compte de service.
    Retourne l'URL du classeur.
    """
    if not prices:
        raise ValueError("Aucune donnée à exporter")

    if client is None:
        import gspread  # import local : dépendance utile uniquement pour cet export

        client = gspread.service_account(filename=credentials) if credentials else gspread.service_account()

    sh = _open_spreadsheet(client, spreadsheet)

    enriched = {ticker: add_indicators(raw) for ticker, raw in prices.items()}
    summaries = [summarize(ticker, df) for ticker, df in enriched.items()]

    # La synthèse en premier, comme dans le rapport Excel
    _write_worksheet(sh, SUMMARY_TITLE, summary_to_rows(summaries))
    for ticker, df in enriched.items():
        logger.info("Google Sheets : écriture de la feuille %s", ticker)
        _write_worksheet(sh, ticker, dataframe_to_rows(df))
    return getattr(sh, "url", spreadsheet)
