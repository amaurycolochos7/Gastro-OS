# Normaliza CSS heredado a los tokens del sistema de diseño de GastroOS.
# - Colores hex de paletas paralelas -> var(--token)
# - font-size -> escala --text-*
# - border-radius -> escala --radius-*
# - box-shadow decorativas -> 3 niveles (los anillos de foco e inset se conservan)
# - font-weight 800 -> 700
# El bloque `@media print { ... }` se deja intacto (tickets y corte de caja).
import re, sys, io

COLORS = {
    # Gray (POS v2)
    '#111827': 'var(--ink)', '#1f2937': 'var(--ink)', '#374151': 'var(--ink)', '#4b5563': 'var(--ink-2)',
    '#6b7280': 'var(--ink-2)', '#9ca3af': 'var(--ink-3)', '#d1d5db': 'var(--line-strong)', '#e5e7eb': 'var(--line)',
    '#f3f4f6': 'var(--surface-2)', '#f4f6fa': 'var(--bg)', '#f9fafb': 'var(--surface-2)', '#fafafa': 'var(--surface-2)',
    # Slate (tokens viejos usados en duro)
    '#0f172a': 'var(--ink)', '#1e293b': 'var(--ink)', '#334155': 'var(--ink)', '#475569': 'var(--ink-2)',
    '#64748b': 'var(--ink-2)', '#94a3b8': 'var(--ink-3)', '#cbd5e1': 'var(--line-strong)', '#e2e8f0': 'var(--line)',
    '#f1f5f9': 'var(--surface-2)', '#f8fafc': 'var(--bg)',
    # Índigo
    '#4f46e5': 'var(--accent)', '#4338ca': 'var(--accent-hover)', '#3730a3': 'var(--accent-pressed)',
    '#6366f1': 'var(--accent)', '#818cf8': 'var(--accent)', '#eef2ff': 'var(--accent-soft)', '#e0e7ff': 'var(--accent-soft)',
    # Morado del admin y de "plan vencido" -> mismo acento
    '#6c5ce7': 'var(--accent)', '#5a4bd1': 'var(--accent-hover)', '#5b4bd5': 'var(--accent-hover)', '#5f4dd6': 'var(--accent-hover)',
    '#8b7ee0': 'var(--accent)', '#a55eea': 'var(--accent)', '#f0eeff': 'var(--accent-soft)', '#f8f7ff': 'var(--accent-soft)',
    '#1a1a2e': 'var(--ink)', '#0f0f1e': 'var(--ink)', '#1a1a3e': 'var(--ink)', '#e8e8f0': 'var(--line)', '#f0f0f6': 'var(--surface-2)',
    '#f4f5f9': 'var(--bg)', '#fafafe': 'var(--surface-2)', '#9b9bb5': 'var(--ink-3)', '#b0b0c8': 'var(--ink-3)',
    '#d4d4e8': 'var(--line-strong)', '#737373': 'var(--ink-2)', '#f5f5f5': 'var(--surface-2)',
    # Verdes
    '#16a34a': 'var(--success)', '#15803d': 'var(--success)', '#22c55e': 'var(--success-fill)', '#10b981': 'var(--success)',
    '#059669': 'var(--success)', '#047857': 'var(--success)', '#065f46': 'var(--success)', '#ecfdf5': 'var(--success-soft)',
    '#dcfce7': 'var(--success-soft)', '#d1fae5': 'var(--success-soft)', '#f0fdf4': 'var(--success-soft)',
    # Rojos
    '#dc2626': 'var(--danger)', '#ef4444': 'var(--danger)', '#b91c1c': 'var(--danger)', '#991b1b': 'var(--danger)',
    '#f87171': 'var(--danger-fill)', '#fef2f2': 'var(--danger-soft)', '#fee2e2': 'var(--danger-soft)',
    # Ámbar
    '#d97706': 'var(--warning)', '#b45309': 'var(--warning)', '#92400e': 'var(--warning)', '#f59e0b': 'var(--warning-fill)',
    '#fbbf24': 'var(--warning-fill)', '#fef3c7': 'var(--warning-soft)', '#fffbeb': 'var(--warning-soft)', '#ca8a04': 'var(--warning)',
    # Azul
    '#2563eb': 'var(--info)', '#1e40af': 'var(--info)', '#1d4ed8': 'var(--info)', '#3b82f6': 'var(--info-fill)',
    '#dbeafe': 'var(--info-soft)', '#eff6ff': 'var(--info-soft)',
    # Paletas sueltas de badges (rol, estado): se llevan a acento / neutro / estados
    '#6c3ce0': 'var(--accent)', '#8b5cf6': 'var(--accent)', '#a78bfa': 'var(--accent)', '#ede9fe': 'var(--accent-soft)',
    '#f3e8ff': 'var(--accent-soft)', '#6b21a8': 'var(--accent-ink)', '#a5b4fc': 'var(--accent-soft)',
    '#fce7f3': 'var(--surface-2)', '#9d174d': 'var(--ink-2)', '#e0f2fe': 'var(--info-soft)', '#075985': 'var(--info)',
    '#34d399': 'var(--success-fill)', '#166534': 'var(--success)', '#bbf7d0': 'var(--success-soft)',
    '#78350f': 'var(--warning)', '#fde68a': 'var(--warning-soft)', '#fecaca': 'var(--danger-soft)', '#fca5a5': 'var(--danger-fill)',
    '#a7f3d0': 'var(--success-soft)', '#c7d2fe': 'var(--accent-soft)',
}

def font_token(v):
    raw = v.strip()
    m = re.fullmatch(r'([\d.]+)(px|rem)', raw)
    if not m:
        return None
    n = float(m.group(1)) * (16 if m.group(2) == 'rem' else 1)
    if n < 11.5: return 'var(--text-2xs)'
    if n < 12.5: return 'var(--text-xs)'
    if n < 13.8: return 'var(--text-sm)'
    if n < 15.8: return 'var(--text-base)'
    if n < 18.5: return 'var(--text-md)'
    if n < 22.5: return 'var(--text-lg)'
    if n < 26: return 'var(--text-xl)'
    if n < 30: return 'var(--text-2xl)'
    if n < 34: return 'var(--text-3xl)'
    if n <= 42: return 'var(--text-4xl)'
    return None  # cifras gigantes: se respetan

def radius_token(v):
    raw = v.strip()
    m = re.fullmatch(r'([\d.]+)px', raw)
    if raw in ('50%',):
        return 'var(--radius-round)'
    if not m:
        return None
    n = float(m.group(1))
    if n == 0: return None
    if n <= 6: return 'var(--radius-xs)'
    if n <= 9: return 'var(--radius-sm)'
    if n <= 13: return 'var(--radius-md)'
    if n <= 17: return 'var(--radius-lg)'
    if n <= 24: return 'var(--radius-xl)'
    return 'var(--radius-pill)'

def shadow_token(v):
    raw = v.strip()
    if raw.startswith('var(') or raw in ('none', '0', 'inherit'):
        return None
    if 'inset' in raw or re.match(r'^0 0 0 ', raw):
        return None  # anillos de foco / bordes simulados
    blurs = [float(b) for b in re.findall(r'-?[\d.]+(?:px)?\s+-?[\d.]+(?:px)?\s+([\d.]+)px', raw)]
    if not blurs:
        return None
    b = max(blurs)
    if b >= 40: return 'var(--shadow-modal)'
    if b >= 14: return 'var(--shadow-float)'
    return 'var(--shadow-raised)'

def transform(css):
    stats = {'color': 0, 'font': 0, 'radius': 0, 'shadow': 0, 'weight': 0, 'gradient': 0}
    def color_sub(m):
        h = m.group(0).lower()
        if len(h) == 4:
            return m.group(0)
        if h in COLORS:
            stats['color'] += 1
            return COLORS[h]
        return m.group(0)
    css = re.sub(r'#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b', color_sub, css)
    def decl(prop, fn, key):
        nonlocal css
        def sub(m):
            t = fn(m.group(2))
            if t is None:
                return m.group(0)
            stats[key] += 1
            return f'{m.group(1)}{t}{m.group(3)}'
        css = re.sub(r'(' + prop + r'\s*:\s*)([^;{}!]+?)(\s*(?:!important)?\s*;)', sub, css)
    decl(r'(?<![-\w])font-size', font_token, 'font')
    decl(r'(?<![-\w])border-radius', radius_token, 'radius')
    decl(r'(?<![-\w])box-shadow', shadow_token, 'shadow')
    # Degradados decorativos -> color sólido (primer color del degradado).
    def grad_sub(m):
        inner = m.group(1)
        colors = re.findall(r'var\(--[\w-]+\)|rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b|\bwhite\b|\btransparent\b', inner)
        if not colors:
            return m.group(0)
        stats['gradient'] = stats.get('gradient', 0) + 1
        return colors[0]
    css = re.sub(r'linear-gradient\(((?:[^()]|\([^()]*\))*)\)', grad_sub, css)
    css, n = re.subn(r'(font-weight\s*:\s*)800', r'\g<1>700', css)
    stats['weight'] += n
    return css, stats

def split_print(css):
    i = css.find('@media print')
    if i < 0:
        return css, '', ''
    j = css.index('{', i)
    depth, k = 1, j + 1
    while depth:
        if css[k] == '{': depth += 1
        elif css[k] == '}': depth -= 1
        k += 1
    return css[:i], css[i:k], css[k:]

for path in sys.argv[1:]:
    s = io.open(path, encoding='utf-8').read()
    before, printblock, after = split_print(s)
    b2, s1 = transform(before)
    a2, s2 = transform(after)
    total = {k: s1.get(k, 0) + s2.get(k, 0) for k in s1}
    io.open(path, 'w', encoding='utf-8', newline='\n').write(b2 + printblock + a2)
    print(path, total, 'print-block-kept' if printblock else '')
