"""Tests de l'export Google Sheets avec un faux client (aucun appel réseau)."""

import math

import pandas as pd
import pytest

from bourse_tracker.gsheet_export import _cell, dataframe_to_rows, export_to_gsheet


class FakeWorksheet:
    def __init__(self, title):
        self.title = title
        self.values = None
        self.cleared = False
        self.frozen = None

    def clear(self):
        self.cleared = True

    def resize(self, rows, cols):
        pass

    def update(self, values, range_name=None, **kwargs):
        self.values = values

    def format(self, rng, fmt):
        pass

    def freeze(self, rows=None, cols=None):
        self.frozen = rows


class FakeSpreadsheet:
    url = "https://docs.google.com/spreadsheets/d/FAKE"

    def __init__(self, existing=()):
        self.sheets = {t: FakeWorksheet(t) for t in existing}
        self.order = list(existing)

    def worksheet(self, title):
        if title not in self.sheets:
            raise KeyError(title)
        return self.sheets[title]

    def add_worksheet(self, title, rows, cols):
        self.sheets[title] = FakeWorksheet(title)
        self.order.append(title)
        return self.sheets[title]


class FakeClient:
    def __init__(self, spreadsheet):
        self.spreadsheet = spreadsheet
        self.opened_with = None

    def open(self, name):
        self.opened_with = ("name", name)
        return self.spreadsheet

    def open_by_key(self, key):
        self.opened_with = ("key", key)
        return self.spreadsheet

    def open_by_url(self, url):
        self.opened_with = ("url", url)
        return self.spreadsheet


def make_prices(n=60, start=100.0):
    idx = pd.date_range("2025-01-01", periods=n, freq="B", name="Date")
    values = [start + i for i in range(n)]
    return pd.DataFrame(
        {"Open": values, "High": values, "Low": values, "Close": values, "Volume": 1000},
        index=idx,
    )


def test_cell_conversion():
    assert _cell(pd.Timestamp("2025-01-02")) == "2025-01-02"
    assert _cell(float("nan")) == ""
    assert _cell(None) == ""
    assert _cell(1.234567) == 1.2346
    assert _cell("HAUSSIER") == "HAUSSIER"


def test_dataframe_to_rows_has_no_nan():
    rows = dataframe_to_rows(make_prices(5))
    assert rows[0][0] == "Date"
    assert rows[1][0] == "2025-01-01"
    flat = [v for row in rows[1:] for v in row]
    assert not any(isinstance(v, float) and math.isnan(v) for v in flat)


def test_export_creates_summary_first_and_one_sheet_per_ticker():
    sh = FakeSpreadsheet()
    client = FakeClient(sh)
    url = export_to_gsheet({"AAA": make_prices(), "BBB": make_prices(start=50)}, "Mon suivi", client=client)

    assert url == FakeSpreadsheet.url
    assert client.opened_with == ("name", "Mon suivi")
    assert sh.order == ["Synthèse", "AAA", "BBB"]
    summary = sh.sheets["Synthèse"].values
    assert summary[0][0] == "Ticker"
    assert [row[0] for row in summary[1:]] == ["AAA", "BBB"]
    assert len(sh.sheets["AAA"].values) == 61  # en-tête + 60 jours
    assert sh.sheets["AAA"].frozen == 1


def test_export_reuses_existing_sheet():
    sh = FakeSpreadsheet(existing=["AAA"])
    export_to_gsheet({"AAA": make_prices()}, "Mon suivi", client=FakeClient(sh))
    assert sh.sheets["AAA"].cleared
    assert sh.order == ["AAA", "Synthèse"]


@pytest.mark.parametrize(
    "target, kind",
    [
        ("https://docs.google.com/spreadsheets/d/abc/edit", "url"),
        ("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", "key"),
        ("Suivi bourse", "name"),
    ],
)
def test_open_spreadsheet_by_url_key_or_name(target, kind):
    client = FakeClient(FakeSpreadsheet())
    export_to_gsheet({"AAA": make_prices()}, target, client=client)
    assert client.opened_with[0] == kind


def test_export_empty_raises():
    with pytest.raises(ValueError):
        export_to_gsheet({}, "x", client=FakeClient(FakeSpreadsheet()))
