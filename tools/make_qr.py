"""The code on the back of the frame: opens the at-home page on the same Wi-Fi.

The codes for the two phones are never made here. The frame draws them itself,
because they carry its private key: hold its button for four seconds.

    python tools/make_qr.py
"""
from pathlib import Path

import qrcode

qrcode.make("http://graceframe.local").save(Path(__file__).resolve().parents[1] / "graceframe_local_qr.png")
