"""Tests du chargement des clés API depuis un fichier .env."""

import os

from bourse_tracker.config import load_env, parse_env
from bourse_tracker.sources import TwelveDataSource


def test_parse_env():
    text = """
# commentaire
TWELVEDATA_API_KEY=abc123
export ALPHAVANTAGE_API_KEY = "x y z"
AUTRE='q'
VIDE=
AVEC_COMMENTAIRE=val # note
ligne invalide
"""
    assert parse_env(text) == {
        "TWELVEDATA_API_KEY": "abc123",
        "ALPHAVANTAGE_API_KEY": "x y z",
        "AUTRE": "q",
        "VIDE": "",
        "AVEC_COMMENTAIRE": "val",
    }


def test_load_env_sans_ecraser(tmp_path, monkeypatch):
    monkeypatch.delenv("BT_TEST_NOUVELLE", raising=False)
    monkeypatch.setenv("BT_TEST_EXISTANTE", "originale")
    env = tmp_path / ".env"
    env.write_text("BT_TEST_NOUVELLE=1\nBT_TEST_EXISTANTE=remplacee\n", encoding="utf-8")

    added = load_env([tmp_path / "absent.env", env])

    assert added == ["BT_TEST_NOUVELLE"]
    assert os.environ["BT_TEST_NOUVELLE"] == "1"
    assert os.environ["BT_TEST_EXISTANTE"] == "originale"
    monkeypatch.delenv("BT_TEST_NOUVELLE")


def test_cle_chargee_rend_la_source_disponible(tmp_path, monkeypatch):
    monkeypatch.delenv("TWELVEDATA_API_KEY", raising=False)
    assert not TwelveDataSource().available
    (tmp_path / ".env").write_text("TWELVEDATA_API_KEY=cle-de-test\n", encoding="utf-8")
    load_env([tmp_path / ".env"])
    assert TwelveDataSource().available
    monkeypatch.delenv("TWELVEDATA_API_KEY")


def test_aucun_fichier(tmp_path):
    assert load_env([tmp_path / ".env"]) == []
