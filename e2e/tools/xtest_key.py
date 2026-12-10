"""Press a key combination through the X server's XTEST extension, as a real keyboard would.

Usage: python3 -I xtest_key.py ctrl+shift+F9
Prints the wall-clock time in ms (Date.now() scale) just before the key goes down, so a test can
measure app time from the press. Needs X11 and python-xlib; exits 2 when either is missing.
"""
import sys
import time

try:
    from Xlib import X, XK, display
    from Xlib.ext import xtest
except ImportError:
    sys.exit(2)

NAMES = {"ctrl": "Control_L", "shift": "Shift_L", "alt": "Alt_L", "super": "Super_L"}


def main() -> None:
    try:
        d = display.Display()
    except Exception:
        sys.exit(2)
    codes = []
    for part in sys.argv[1].split("+"):
        sym = XK.string_to_keysym(NAMES.get(part.lower(), part))
        code = d.keysym_to_keycode(sym)
        if not code:
            sys.exit(3)
        codes.append(code)
    print(int(time.time() * 1000), flush=True)
    for c in codes:
        xtest.fake_input(d, X.KeyPress, c)
    for c in reversed(codes):
        xtest.fake_input(d, X.KeyRelease, c)
    d.sync()


main()
