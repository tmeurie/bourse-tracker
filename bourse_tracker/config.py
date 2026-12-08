"""Chargement des clés API depuis un fichier ``.env`` (jamais publié : voir .gitignore).

Format : une ligne ``NOM=valeur`` par variable, ``#`` pour les commentaires.
Une variable déjà définie dans l'environnement n'est jamais écrasée.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def parse_env(text: str) -> dict[str, str]:
    """Analyse le contenu d'un fichier .env."""
    values = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()  # commentaire en fin de ligne
        if key:
            values[key] = value
    return values


def load_env(paths: list[Path] | None = None) -> list[str]:
    """Charge le premier fichier .env trouvé (dossier courant, puis racine du projet).

    Retourne les noms des variables ajoutées (jamais leurs valeurs).
    """
    candidates = paths or [Path.cwd() / ".env", PROJECT_ROOT / ".env"]
    for path in dict.fromkeys(candidates):
        if path.is_file():
            added = []
            for key, value in parse_env(path.read_text(encoding="utf-8")).items():
                if value and key not in os.environ:
                    os.environ[key] = value
                    added.append(key)
            if added:
                logger.info("Variables chargées depuis %s : %s", path, ", ".join(added))
            return added
    return []
