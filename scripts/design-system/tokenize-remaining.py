"""Segunda pasada de normalización: blancos, matices de estado y variantes hover.

Uso: python scripts/design-system/tokenize-remaining.py <archivo.css> [...]
- `color: #fff` → var(--on-accent); fondos/bordes blancos → var(--surface).
- rgba() de acento/estado con alfa baja → su token *-soft.
- Variantes hover sueltas → tokens *-soft-hover / *-hover nuevos (definidos en tokens.css).
No toca @media print.
"""
import io, re, sys

HOVER = {
    '#e2e5ff': 'var(--accent-soft-hover)',
    '#fbdadd': 'var(--danger-soft-hover)',
    '#18692b': 'var(--success-hover)',
    '#f59600': 'var(--warning-fill-hover)',
    '#1d1d1f': 'var(--ink)',
}
TINT = {
    (79, 70, 229): '--accent-soft', (99, 102, 241): '--accent-soft', (108, 92, 231): '--accent-soft',
    (22, 163, 74): '--success-soft', (34, 197, 94): '--success-soft', (16, 185, 129): '--success-soft',
    (239, 68, 68): '--danger-soft', (220, 38, 38): '--danger-soft',
    (217, 119, 6): '--warning-soft', (245, 158, 11): '--warning-soft',
    (37, 99, 235): '--info-soft', (59, 130, 246): '--info-soft',
}

def split_print(s):
    m = re.search(r'@media\s+print[^{]*\{', s)
    if not m:
        return s, ''
    depth, j = 1, m.end()
    while j < len(s) and depth:
        depth += {'{': 1, '}': -1}.get(s[j], 0)
        j += 1
    return s[:m.start()] + '\0PRINT\0' + s[j:], s[m.start():j]

def tint(mo):
    r, g, b, a = int(mo.group(1)), int(mo.group(2)), int(mo.group(3)), float(mo.group(4))
    tok = TINT.get((r, g, b))
    if tok and a <= 0.25:
        return f'var({tok})'
    return mo.group(0)

for path in sys.argv[1:]:
    src = io.open(path, encoding='utf-8').read()
    body, printed = split_print(src)
    before = body
    body = re.sub(r'(?<![\w-])(color\s*:\s*)#fff(?:fff)?\b', r'\1var(--on-accent)', body, flags=re.I)
    body = re.sub(r'((?:background(?:-color)?|border(?:-\w+)?-color|border-top-color|fill)\s*:\s*)#fff(?:fff)?\b', r'\1var(--surface)', body, flags=re.I)
    body = re.sub(r'(border(?:-\w+)?\s*:\s*[^;]*?)#fff(?:fff)?\b', r'\1var(--surface)', body, flags=re.I)
    for hx, tok in HOVER.items():
        body = re.sub(re.escape(hx) + r'\b', tok, body, flags=re.I)
    body = re.sub(r'rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)', tint, body)
    out = body.replace('\0PRINT\0', printed)
    io.open(path, 'w', encoding='utf-8', newline='\n').write(out)
    left = re.findall(r'#[0-9a-fA-F]{3,8}\b', body)
    print(f'{path}: {"sin cambios" if before == body else "normalizado"}; hex restantes fuera de print: {sorted(set(left)) or "ninguno"}')
