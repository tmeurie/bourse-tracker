"""Application de bureau : Bourse Tracker dans sa propre fenêtre Windows.

Lancement : ``pythonw -m bourse_tracker.desktop`` (sans console), ou via le raccourci
créé par ``scripts/installer-bureau.ps1``.

Le serveur local démarre en arrière-plan, puis l'interface s'ouvre dans une fenêtre
dédiée grâce au mode application d'Edge ou de Chrome (``--app``) : ni barre d'adresse,
ni onglets, un profil séparé. Fermer la fenêtre arrête le serveur. Le port est fixe
pour que les données enregistrées (listes, portefeuille, alertes) soient conservées.
"""

from __future__ import annotations

import argparse
import logging
import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from .app import App, MarketService, create_server
from .cli import setup_logging
from .config import load_env

DEFAULT_PORT = 8731
APP_DIR_NAME = "BourseTracker"


def data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / ".local" / "share")
    path = Path(base) / APP_DIR_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def find_browser() -> str | None:
    """Edge ou Chrome : leur mode --app fournit la fenêtre d'application."""
    roots = [os.environ.get(v) for v in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA")]
    for root in filter(None, roots):
        for rel in ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"):
            if (Path(root) / rel).is_file():
                return str(Path(root) / rel)
    for name in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    return None


def port_in_use(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def is_bourse_tracker(url: str) -> bool:
    """Vrai si le serveur déjà présent sur le port est bien Bourse Tracker."""
    try:
        with urllib.request.urlopen(url + "api/config", timeout=2) as res:
            return res.status == 200 and b"instruments" in res.read(4096)
    except Exception:
        return False


def window_command(browser: str, url: str, profile: Path) -> list[str]:
    return [browser, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1440,900",
            "--no-first-run", "--no-default-browser-check", "--disable-features=Translate"]


def wait_until_up(url: str, timeout: float = 10.0) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if is_bourse_tracker(url):
            return True
        time.sleep(0.15)
    return False


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="bourse-tracker-desktop", description="Ouvre Bourse Tracker dans sa propre fenêtre.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port local (défaut : {DEFAULT_PORT})")
    parser.add_argument("--csv-dir", default=str(data_dir() / "data"), help="Dossier des fichiers CSV")
    parser.add_argument("--page", default="", help="Page à ouvrir, ex. /actif/NVDA ou /catalogue")
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args(argv)
    setup_logging(args.verbose, data_dir() / "bourse-tracker.log")
    load_env()

    url = f"http://127.0.0.1:{args.port}/"
    server = None
    if port_in_use(args.port):
        if not is_bourse_tracker(url):
            logging.error("Le port %s est occupé par un autre programme. Relancez avec --port.", args.port)
            return 1
        logging.info("Bourse Tracker tourne déjà : ouverture d'une nouvelle fenêtre.")
    else:
        server = create_server("127.0.0.1", args.port, App(MarketService(args.csv_dir)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        wait_until_up(url)
        logging.info("Serveur démarré sur %s", url)

    browser = find_browser()
    try:
        if browser:
            # Bloque jusqu'à la fermeture de la fenêtre (profil dédié : processus propre à l'application)
            page = url + ("#" + args.page if args.page.startswith("/") else "")
            subprocess.run(window_command(browser, page, data_dir() / "fenetre"), check=False)
        else:
            logging.warning("Ni Edge ni Chrome trouvé : ouverture dans le navigateur par défaut.")
            webbrowser.open(url)
            if server:
                threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        if server:
            server.shutdown()
            server.server_close()
            logging.info("Fenêtre fermée : serveur arrêté.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
