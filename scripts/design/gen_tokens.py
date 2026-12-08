"""Generate the token stylesheet from DESIGN.md. Usage: python3 -I scripts/design/gen_tokens.py DESIGN.md > src/renderer/src/styles/tokens.css"""
import re, sys, yaml
text = open(sys.argv[1]).read()
data = {}
for b in re.findall(r"```yaml\n(.*?)```", text, re.S):
    d = yaml.safe_load(b)
    if isinstance(d, dict): data.update(d)
c, o = data["colors"], data["overlays"]
def block(sel, theme):
    lines = [f"  --color-{k}: {v};" for k, v in c[theme].items()]
    lines += [f"  --{k}: {v};" for k, v in o[theme].items()]
    return sel + " {\n" + "\n".join(lines) + "\n}\n"
print("/* generated from DESIGN.md colors + overlays; do not edit by hand */")
# Dark applies through the .dark class on <html>, which main sets on the served page from the
# resolved theme (nativeTheme), so the first frame is right; CSS prefers-color-scheme does not
# follow nativeTheme on every Linux desktop, so it is not used.
print(block(":root", "light") + block(":root.dark", "dark"))
