"""Parse every YAML block in DESIGN.md, check declared contrast pairs, and write the table.

Usage: python3 -I check_contrast.py <DESIGN.md> [--write]
--write writes the table to docs/design/contrast.md, next to DESIGN.md's docs/ tree.
Exit 1 if any YAML block fails to parse or any pair is below its threshold.
"""
import os, re, sys, yaml

TEXT, UI = 4.5, 3.0
# (foreground, background, kind, what it is[, only this theme])
# A theme-limited pair is a documented exception: DESIGN.md (Colors) states the other theme's rule.
PAIRS = [
    ("ink", "ground", TEXT, "body text on the ground"),
    ("ink", "surface", TEXT, "body text on the pane, rows, and the pane head; keycap ink; neutral env tag text"),
    ("ink-muted", "ground", TEXT, "meta on the ground; search placeholder, icon, and Ctrl K keycaps in the recessed well"),
    ("ink-muted", "surface", TEXT, "meta, back link, inactive tabs, row and code hints, kind icons, and a VOID row's title and meta on the pane"),
    ("ink", "surface-hover", TEXT, "text on a hovered row or value cell"),
    ("ink-muted", "surface-hover", TEXT, "value-cell Copy hint and meta on the hover tint"),
    ("rail-text", "rail", TEXT, "rail items"),
    ("rail-muted", "rail", TEXT, "rail labels and counts, scrollbar thumb, rail keycap text"),
    ("rail-text", "rail-active", TEXT, "hovered rail item, rail project filter text"),
    ("rail-muted", "rail-active", TEXT, "count on a hovered rail item, rail filter placeholder"),
    ("on-primary", "primary", TEXT, "primary button"),
    ("rail-button-fg", "rail-button-bg", TEXT, "Lock button"),
    ("on-accent", "accent", TEXT, "text on accent"),
    ("on-accent", "accent-hover", TEXT, "text on accent hover"),
    ("accent", "surface", UI, "selected row edge, active tab underline, switch on"),
    ("accent", "ground", UI, "accent on the ground"),
    ("ink", "accent-soft", TEXT, "selected row text, active rail item, clipboard pill, neutral env tag on a selected row"),
    ("accent", "accent-soft", UI, "selected row edge, tonal button edge, active pin"),
    ("ink-muted", "accent-soft", TEXT, "selected row meta and kind icon, active rail count"),
    ("control-border", "accent-soft", UI, "neutral env tag outline on a selected row"),
    ("danger", "accent-soft", TEXT, "damaged meta on a selected row (dark uses ink)", "light"),
    ("accent", "rail", UI, "focus ring, caret, pin on the rail"),
    ("ink", "selection", TEXT, "selected text, the rail included"),
    ("control-border", "rail", UI, "Lock button edge on the rail"),
    ("rail-button-fg", "rail-button-bg", TEXT, "Lock button label"),
    ("on-primary", "primary-hover", TEXT, "primary button hover"),
    ("danger", "surface", TEXT, "VOID stamp, errors, damaged meta, TOTP seconds in the last 5 s"),
    ("danger", "ground", TEXT, "errors on the lock screen"),
    ("danger", "danger-fill", TEXT, "form-level error text and icon on its inline message ground"),
    ("ink", "danger-fill", TEXT, "body text inside an inline danger message"),
    ("success", "success-fill", TEXT, "confirmation text and check on its inline message ground"),
    ("ink", "success-fill", TEXT, "body text inside an inline success message"),
    ("success", "surface", UI, "state icon: success check beside a health line or backup row"),
    ("warning", "surface", UI, "state icon: warning triangle beside a health line, backup row, or dialog title"),
    ("danger", "surface", UI, "state icon: danger circle beside a dialog title or damaged entry"),
    ("env-prod", "surface", TEXT, "prod-toned ledger figure (prod keys) and the chart's prod series"),
    ("on-primary", "danger-hover", TEXT, "destructive button hover"),
    ("stamp", "surface", TEXT, "ROTATED stamp"),
    ("control-border", "ground", UI, "search well edge on its ground fill"),
    ("ink", "warning-fill", TEXT, "auto-lock bar and lock notice text"),
    ("surface", "ink", TEXT, "tooltip"),
    ("code-ink", "code-bg", TEXT, "code text"),
    ("ink-muted", "code-bg", TEXT, "code-block Copy hint"),
    ("syntax-keyword", "code-bg", TEXT, "code keyword"),
    ("syntax-string", "code-bg", TEXT, "code string"),
    ("syntax-number", "code-bg", TEXT, "code number"),
    ("syntax-comment", "code-bg", TEXT, "code comment"),
    ("syntax-function", "code-bg", TEXT, "code function"),
    ("syntax-punctuation", "code-bg", TEXT, "code punctuation"),
    ("diff-added", "surface", TEXT, "+ mark"),
    ("diff-removed", "surface", TEXT, "− mark"),
    ("diff-changed", "surface", TEXT, "~ mark"),
    ("success", "surface", TEXT, "success text"),
    ("frost-edge", "surface", UI, "hidden-value strip edge"),
    ("ink", "frost-fill", TEXT, "lock-strip left zone title and values"),
    ("ink-muted", "frost-fill", TEXT, "lock-strip left zone copy, labels, and step labels"),
    ("control-border", "frost-fill", UI, "step numbers and keycaps inside the lock-strip left zone"),
    ("success", "frost-fill", UI, "completed setup step indicator inside the lock-strip left zone"),
    ("control-border", "surface", UI, "input, button, keycap, and neutral env tag edge; search well edge against the pane"),
    ("focus", "surface", UI, "focus ring on the pane, search field focus edge"),
    ("focus", "ground", UI, "focus ring on the ground, search field focus edge inside the well"),
    ("warning", "surface", UI, "paste-preview warning icon and edge"),
    ("ink-muted", "ground-line", UI, "TOTP ring on its track"),
    ("danger", "ground-line", UI, "TOTP ring in the last 5 s"),
    ("accent", "ground-line", UI, "progress bar on its track"),
    ("ink", "surface", UI, "listbox focus ring around the selected row"),
    ("warning", "warning-fill", UI, "auto-lock bar and lock notice edge"),
    ("primary", "surface", UI, "switch on, checkbox"),
    # env tag text sits on its own fill
    ("on-primary", "env-prod", TEXT, "prod env tag text"),
    ("ink", "env-staging", TEXT, "staging env tag text (dark uses on-primary)", "light"),
    ("on-primary", "env-staging", TEXT, "staging env tag text (light uses ink)", "dark"),
    # the rail prod dot (6px, non-text)
    ("env-prod", "rail", UI, "prod dot on a rail project"),
    ("env-prod", "rail-active", UI, "prod dot on a hovered rail project"),
    ("env-prod", "accent-soft", UI, "prod dot on the active rail project"),
]

def lum(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def main():
    path = sys.argv[1]
    text = open(path).read()
    blocks = re.findall(r"```yaml\n(.*?)```", text, re.S)
    colors, bad = None, 0
    for i, b in enumerate(blocks, 1):
        try:
            data = yaml.safe_load(b)
        except yaml.YAMLError as e:
            print(f"YAML block {i} FAILS to parse: {e}"); bad += 1; continue
        if isinstance(data, dict) and "colors" in data:
            colors = data["colors"]
    print(f"YAML blocks parsed: {len(blocks) - bad}/{len(blocks)}")
    rows, fails = [], 0
    for theme in ("light", "dark"):
        t = colors[theme]
        for fg, bg, need, what, *only in PAIRS:
            if only and only[0] != theme:
                continue
            r = ratio(t[fg], t[bg])
            ok = r >= need
            fails += not ok
            rows.append((theme, fg, bg, what, r, need, ok))
            if not ok:
                print(f"FAIL {theme}: {fg} {t[fg]} on {bg} {t[bg]} = {r:.2f} (needs {need}) — {what}")
    print(f"pairs checked: {len(rows)}, failures: {fails}")
    if "--write" in sys.argv and not fails and not bad:
        out = ["| Theme | Foreground | Background | Use | Ratio | Needs |", "| --- | --- | --- | --- | --- | --- |"]
        out += [f"| {th} | `{fg}` | `{bg}` | {w} | {r:.2f} | {n} |" for th, fg, bg, w, r, n, _ in rows]
        head = ["# Checked contrast", "",
                "Generated by scripts/design/check_contrast.py — do not edit. Regenerate with",
                "`python3 -I scripts/design/check_contrast.py DESIGN.md --write`. Rules and exceptions are in DESIGN.md, Colors.", ""]
        dest = os.path.join(os.path.dirname(os.path.abspath(path)), "docs", "design", "contrast.md")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        open(dest, "w").write("\n".join(head + out) + "\n")
        print("table written to", dest)
    sys.exit(1 if fails or bad else 0)


main()
