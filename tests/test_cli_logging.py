"""Tests de la journalisation dans un fichier (option --log-file)."""

import logging

import pytest

from bourse_tracker import cli


@pytest.fixture(autouse=True)
def restore_root_logger():
    """Remet le logger racine dans son état d'origine après chaque test."""
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    for handler in root.handlers:
        if handler not in handlers:
            handler.close()
    root.handlers[:] = handlers
    root.setLevel(level)


def test_parse_args_log_file():
    args = cli.parse_args(["AAPL", "--log-file", "logs/run.log"])
    assert args.log_file == "logs/run.log"
    assert cli.parse_args(["AAPL"]).log_file is None


def test_setup_logging_ecrit_dans_le_fichier(tmp_path):
    log_file = tmp_path / "logs" / "bourse.log"  # le dossier n'existe pas encore
    cli.setup_logging(verbose=False, log_file=log_file)

    logging.info("message de test")
    logging.debug("détail technique")

    contenu = log_file.read_text(encoding="utf-8")
    assert "[INFO] root : message de test" in contenu
    # Le fichier garde aussi les messages DEBUG, même sans --verbose
    assert "[DEBUG] root : détail technique" in contenu


def test_main_journalise_une_erreur(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "fetch_many", lambda tickers, period, sources=None: {})
    log_file = tmp_path / "bourse.log"

    code = cli.main(["INCONNU", "--log-file", str(log_file)])

    assert code == 1
    assert "Aucun ticker n'a pu être récupéré." in log_file.read_text(encoding="utf-8")
