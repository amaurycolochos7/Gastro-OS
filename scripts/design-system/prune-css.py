"""Elimina reglas CSS cuyas clases ya no se usan en ningún componente.

Uso:
  python scripts/design-system/prune-css.py src/app/globals.css          # informe
  python scripts/design-system/prune-css.py src/app/globals.css --apply  # aplica

Conservador:
- Una regla se borra solo si TODOS sus selectores contienen al menos una clase
  sin uso (si un selector de la lista sigue vivo, la regla se queda completa).
- Nunca toca @media print, @font-face, @keyframes ni reglas sin clases (html, body, :root…).
- Una clase cuenta como usada si su nombre aparece en cualquier .ts/.tsx, o si empieza
  por un prefijo que el código arma dinámicamente (`prefijo-${…}` o 'prefijo-' + …).
"""
import io, os, re, sys

ROOT = 'src'
path = sys.argv[1]
apply = '--apply' in sys.argv

code = []
for r, _, fs in os.walk(ROOT):
    for f in fs:
        if f.endswith(('.ts', '.tsx')):
            code.append(io.open(os.path.join(r, f), encoding='utf-8').read())
code = '\n'.join(code)

dyn_prefixes = set(re.findall(r"([A-Za-z][\w-]*[-_])\$\{", code))
dyn_prefixes |= set(re.findall(r"['\"]([A-Za-z][\w-]*[-_])['\"]\s*\+", code))
# Módulos CSS (s.foo / s[`pill_${x}`]) no aplican aquí: este script es para CSS global.

word_cache = {}
def used(cls):
    if cls in word_cache:
        return word_cache[cls]
    ok = re.search(r'(?<![\w-])' + re.escape(cls) + r'(?![\w-])', code) is not None
    if not ok:
        ok = any(cls.startswith(p) for p in dyn_prefixes)
    word_cache[cls] = ok
    return ok

css = io.open(path, encoding='utf-8').read()

def parse(text, start=0, end=None):
    """Devuelve lista de (sel, body_start, body_end, rule_start, rule_end)."""
    end = len(text) if end is None else end
    out, i = [], start
    while i < end:
        # saltar comentarios y espacios
        if text.startswith('/*', i):
            j = text.find('*/', i + 2)
            i = end if j == -1 else j + 2
            continue
        if text[i].isspace():
            i += 1
            continue
        b = text.find('{', i)
        if b == -1 or b >= end:
            break
        sel = text[i:b].strip()
        depth, j = 1, b + 1
        while j < end and depth:
            if text.startswith('/*', j):
                k = text.find('*/', j + 2)
                j = k + 2
                continue
            if text[j] == '{': depth += 1
            elif text[j] == '}': depth -= 1
            j += 1
        out.append((sel, b + 1, j - 1, i, j))
        i = j
    return out

removals = []
def visit(rules):
    for sel, bs, be, rs, re_ in rules:
        if sel.startswith('@'):
            low = sel.lower()
            if low.startswith('@media') and 'print' not in low:
                visit(parse(css, bs, be))
            continue
        selectors = [x.strip() for x in sel.split(',') if x.strip()]
        dead_all = True
        for x in selectors:
            classes = re.findall(r'\.([A-Za-z_][\w-]*)', x)
            if not classes or all(used(c) for c in classes):
                dead_all = False
                break
        if dead_all:
            removals.append((rs, re_, sel))

visit(parse(css))
print(f'{len(removals)} reglas sin uso en {path}')
for _, _, sel in removals[:400]:
    print('  -', sel.replace('\n', ' ')[:100])

if apply and removals:
    out, last = [], 0
    for rs, re_, _ in sorted(removals):
        out.append(css[last:rs])
        last = re_
    out.append(css[last:])
    new = ''.join(out)
    new = re.sub(r'@media[^{]+\{\s*\}', '', new)          # media queries vacías
    new = re.sub(r'\n{3,}', '\n\n', new)
    io.open(path, 'w', encoding='utf-8', newline='\n').write(new)
    print('aplicado:', len(css), '->', len(new), 'bytes')
