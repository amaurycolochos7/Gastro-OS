/**
 * PostCSS: compatibilidad con Safari 12 (iPad mini 2 / iOS 12).
 *
 * 1. `inset: …`            → top/right/bottom/left (inset llegó en Safari 14.1;
 *                             sin esto los overlays de los modales no cubren).
 * 2. `position: sticky`    → añade `position: -webkit-sticky` antes.
 * 3. `backdrop-filter`     → añade `-webkit-backdrop-filter`.
 * 4. `gap` en flexbox      → Safari < 14.1 lo ignora (todo queda pegado). Para
 *    cada regla flex con gap se genera un fallback con márgenes que SÓLO aplica
 *    bajo `html.no-flexgap` (la clase la pone un script del layout raíz cuando
 *    el navegador no soporta flex gap). En navegadores modernos no cambia nada.
 */

const GAP_PROPS = new Set(['gap', 'grid-gap', 'row-gap', 'column-gap'])
const LAYOUT_PROPS = new Set(['display', 'flex-direction', 'flex-flow', ...GAP_PROPS])

function splitValue(value) {
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of value.trim()) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (/\s/.test(ch) && depth === 0) {
      if (cur) parts.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur) parts.push(cur)
  return parts
}

function inKeyframes(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return true
  }
  return false
}

/** Lee display / dirección / gaps declarados en una regla. */
function readLayout(rule) {
  const info = {}
  rule.each((d) => {
    if (d.type !== 'decl') return
    const prop = d.prop.toLowerCase()
    const v = d.value.trim()
    if (prop === 'display') info.display = v
    else if (prop === 'flex-direction') info.direction = v
    else if (prop === 'flex-flow') {
      const dir = splitValue(v).find((x) => x.startsWith('row') || x.startsWith('column'))
      if (dir) info.direction = dir
    } else if (prop === 'gap' || prop === 'grid-gap') {
      const [row, col] = splitValue(v)
      info.rowGap = row
      info.colGap = col || row
    } else if (prop === 'row-gap') info.rowGap = v
    else if (prop === 'column-gap') info.colGap = v
  })
  return info
}

const isFlex = (d) => d === 'flex' || d === 'inline-flex'
const isZero = (v) => !v || /^0(px|rem|em)?$/.test(v) || v === 'normal'

function usableSelector(sel) {
  return !/::|:before|:after|^\s*(html|:root)\b/i.test(sel)
}

const plugin = () => ({
  postcssPlugin: 'legacy-safari',
  Once(root, { rule: makeRule, decl: makeDecl }) {
    // ── 1-3: reescritura de declaraciones ──
    root.walkDecls((d) => {
      const prop = d.prop.toLowerCase()
      if (prop === 'inset') {
        const v = splitValue(d.value)
        const [t, r = t, b = t, l = r] = v
        for (const [p, val] of [['top', t], ['right', r], ['bottom', b], ['left', l]]) {
          d.cloneBefore({ prop: p, value: val })
        }
        d.remove()
      } else if (prop === 'position' && d.value.trim() === 'sticky') {
        d.cloneBefore({ value: '-webkit-sticky' })
      } else if (prop === 'backdrop-filter') {
        const hasPrefixed = d.parent.some((n) => n.type === 'decl' && n.prop === '-webkit-backdrop-filter')
        if (!hasPrefixed) d.cloneBefore({ prop: '-webkit-backdrop-filter' })
      }
    })

    // ── 4: flex gap fallback ──
    // Info base (reglas de nivel superior) por selector.
    const base = new Map()
    root.each((node) => {
      if (node.type !== 'rule') return
      const info = readLayout(node)
      for (const sel of node.selectors) {
        base.set(sel, Object.assign({}, base.get(sel), info))
      }
    })

    const rules = []
    root.walkRules((r) => {
      if (inKeyframes(r)) return
      if (r.selector.includes('.no-flexgap')) return
      if (!r.some((n) => n.type === 'decl' && LAYOUT_PROPS.has(n.prop.toLowerCase()))) return
      rules.push(r)
    })

    for (const r of rules) {
      const local = readLayout(r)
      const generated = []

      for (const sel of r.selectors) {
        if (!usableSelector(sel)) continue

        // Utilidades `.gap-*` que se combinan con `.flex` / `.flex-col`.
        if (/^\.gap-[\w-]+$/.test(sel) && local.colGap !== undefined) {
          if (!isZero(local.colGap)) {
            generated.push(makeRule({ selector: `.no-flexgap .flex${sel}:not(.flex-col) > * + *` })
              .append(makeDecl({ prop: 'margin-left', value: local.colGap })))
          }
          if (!isZero(local.rowGap)) {
            generated.push(makeRule({ selector: `.no-flexgap .flex-col${sel} > * + *` })
              .append(makeDecl({ prop: 'margin-top', value: local.rowGap })))
          }
          continue
        }

        const b = base.get(sel) || {}
        const resolved = Object.assign({}, b, local)
        const childSel = `.no-flexgap ${sel} > * + *`

        if (!isFlex(resolved.display)) {
          // Una media query cambia flex → otra cosa: anular el fallback base.
          if (local.display && isFlex(b.display) && r.parent.type !== 'root') {
            generated.push(makeRule({ selector: childSel }).append(
              makeDecl({ prop: 'margin-left', value: '0' }),
              makeDecl({ prop: 'margin-top', value: '0' })))
          }
          continue
        }

        const vertical = (resolved.direction || 'row').startsWith('column')
        const gapValue = vertical ? resolved.rowGap : resolved.colGap
        if (isZero(gapValue)) {
          if (r.parent.type !== 'root' && (local.rowGap !== undefined || local.colGap !== undefined || local.direction)) {
            generated.push(makeRule({ selector: childSel }).append(
              makeDecl({ prop: 'margin-left', value: '0' }),
              makeDecl({ prop: 'margin-top', value: '0' })))
          }
          continue
        }
        generated.push(makeRule({ selector: childSel }).append(
          makeDecl({ prop: vertical ? 'margin-top' : 'margin-left', value: gapValue }),
          makeDecl({ prop: vertical ? 'margin-left' : 'margin-top', value: '0' })))
      }

      let anchor = r
      for (const g of generated) {
        anchor.after(g)
        anchor = g
      }
    }
  },
})
plugin.postcss = true
module.exports = plugin
