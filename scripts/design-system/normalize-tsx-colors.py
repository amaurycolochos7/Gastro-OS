"""Lleva colores hex escritos en TSX (estilos en línea, mapas de color) a tokens.

Uso: python scripts/design-system/normalize-tsx-colors.py <archivo.tsx> [...]
Reutiliza el mapa COLORS de normalize-css.py. Solo toca literales entre comillas
('#xxxxxx' o "#xxxxxx"); deja intactos los que no tienen equivalente y los informa.
"""
import importlib.util, io, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('ncss', os.path.join(here, 'normalize-css.py'))
ncss = importlib.util.module_from_spec(spec)
sys.argv_backup = sys.argv
spec.loader.exec_module(ncss) if False else None  # no ejecutar main del otro script
src = io.open(os.path.join(here, 'normalize-css.py'), encoding='utf-8').read()
m = re.search(r"^COLORS = \{.*?^\}", src, re.S | re.M)
COLORS = eval(m.group(0)[len('COLORS = '):])
EXTRA = {'#fff': 'var(--on-accent)', '#ffffff': 'var(--on-accent)', '#000': 'var(--ink)', '#000000': 'var(--ink)'}

lit = re.compile(r"(['\"])(#[0-9a-fA-F]{3,8})\1")
for path in sys.argv[1:]:
    s = io.open(path, encoding='utf-8').read()
    left = []

    def sub(mo):
        q, hx = mo.group(1), mo.group(2).lower()
        tok = COLORS.get(hx) or EXTRA.get(hx)
        if not tok:
            left.append(hx)
            return mo.group(0)
        return f"{q}{tok}{q}"

    s2 = lit.sub(sub, s)
    io.open(path, 'w', encoding='utf-8', newline='\n').write(s2)
    print(f"{path}: sin equivalente -> {sorted(set(left)) or 'ninguno'}")
