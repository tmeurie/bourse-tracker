"""Tests de l'application de bureau et de l'icône (sans ouvrir de fenêtre)."""

import socket
import struct
import threading
import zlib
from pathlib import Path

from bourse_tracker import desktop, icon
from bourse_tracker.app import App, MarketService, create_server

from test_app import Recorder


def test_icone_ico_valide(tmp_path):
    path = icon.write_icon(tmp_path / "app.ico")
    data = path.read_bytes()
    reserved, kind, count = struct.unpack("<HHH", data[:6])
    assert (reserved, kind, count) == (0, 1, len(icon.SIZES))
    for i, size in enumerate(icon.SIZES):
        w, h, _, _, planes, bpp, length, offset = struct.unpack("<BBBBHHII", data[6 + 16 * i: 22 + 16 * i])
        assert (w or 256) == size and bpp == 32
        assert data[offset:offset + 8] == b"\x89PNG\r\n\x1a\n" and offset + length <= len(data)


def test_logo_transparent_aux_coins_et_menthe_au_bord():
    size = 48
    px = icon.render_rgba(size, ss=2)
    pixel = lambda x, y: px[(y * size + x) * 4:(y * size + x) * 4 + 4]
    assert pixel(0, 0)[3] == 0                      # coin arrondi : transparent
    assert pixel(44, 40)[:3] == bytes(icon.MINT)    # fond menthe
    assert pixel(25, 24)[:3] == bytes(icon.BRASS)   # point laiton au centre
    png = icon.png_bytes(2, bytes(16))
    assert zlib.decompress(png[png.index(b"IDAT") + 4: png.index(b"IEND") - 8])  # flux PNG valide


def test_commande_fenetre(tmp_path):
    cmd = desktop.window_command("edge.exe", "http://127.0.0.1:8731/", tmp_path)
    assert cmd[0] == "edge.exe" and "--app=http://127.0.0.1:8731/" in cmd
    assert f"--user-data-dir={tmp_path}" in cmd


def test_recherche_du_navigateur(tmp_path, monkeypatch):
    edge = tmp_path / "Microsoft/Edge/Application/msedge.exe"
    edge.parent.mkdir(parents=True)
    edge.write_text("")
    for var in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        monkeypatch.setenv(var, str(tmp_path / "vide"))
    monkeypatch.setenv("PROGRAMFILES", str(tmp_path))
    assert Path(desktop.find_browser()) == edge


def test_detection_du_serveur():
    with socket.socket() as s:  # port libre
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    assert not desktop.port_in_use(port)
    server = create_server("127.0.0.1", port, App(MarketService(fetcher=Recorder(), crosschecker=Recorder())))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert desktop.port_in_use(port)
        assert desktop.is_bourse_tracker(f"http://127.0.0.1:{port}/")
    finally:
        server.shutdown()
        server.server_close()
