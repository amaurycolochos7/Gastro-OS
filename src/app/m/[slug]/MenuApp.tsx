'use client'

// Página pública del menú: se arma el pedido y se manda al WhatsApp del negocio (el bot lo reconoce por su código).
// Superficie de MARCA del negocio (no es la interfaz de GastroOS): estilos propios en menu.module.css.
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState } from 'react'
import type { PublicMenu, WebCategory, WebProduct } from '@/lib/web-menu/types'
import type { Coords } from './LocationPicker'
import s from './menu.module.css'

const LocationPicker = dynamic(() => import('./LocationPicker').then((m) => m.LocationPicker), {
    ssr: false,
    loading: () => <div className={s.mapBox} aria-hidden="true" />,
})

type Line = { key: string; productId: string; quantity: number; extraIds: string[]; note: string }
type Service = 'pickup' | 'delivery'

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2)}`
const SAVED = 'gos-web-menu'

export function MenuApp({ menu }: { menu: PublicMenu }) {
    const [cart, setCart] = useState<Line[]>([])
    const [picking, setPicking] = useState<{ product: WebProduct; cat: WebCategory } | null>(null)
    const [checkout, setCheckout] = useState(false)

    const byId = useMemo(() => new Map(menu.categories.flatMap((c) => c.products.map((p) => [p.id, { p, cat: c }] as const))), [menu])
    const lineTotal = (l: Line) => {
        const f = byId.get(l.productId)
        if (!f) return 0
        return (f.p.price + f.cat.extras.filter((e) => l.extraIds.includes(e.id)).reduce((t, e) => t + e.price, 0)) * l.quantity
    }
    const total = cart.reduce((t, l) => t + lineTotal(l), 0)
    const count = cart.reduce((t, l) => t + l.quantity, 0)
    const closed = !!menu.hours && !menu.hours.open
    const canOrder = !closed && !!menu.whatsapp && (menu.delivery || menu.pickup)

    const addLine = (l: Omit<Line, 'key'>) => {
        const key = `${l.productId}|${[...l.extraIds].sort().join(',')}|${l.note.trim().toLowerCase()}`
        setCart((c) => {
            const hit = c.find((x) => x.key === key)
            return hit ? c.map((x) => (x.key === key ? { ...x, quantity: Math.min(20, x.quantity + l.quantity) } : x)) : [...c, { ...l, key }]
        })
    }

    return (
        <div className={s.page}>
            <aside className={s.side}>
                <div className={s.sideInner}>
                    <span className={s.sideBrand}>{menu.businessName}</span>
                    <h1 className={s.sideTitle}>MENÚ</h1>
                    {menu.logo && (
                        // eslint-disable-next-line @next/next/no-img-element -- logo de marca, imagen pequeña
                        <img className={s.logo} src={menu.logo} alt={`Logo de ${menu.businessName}`} width={132} height={132} />
                    )}
                </div>
            </aside>

            <main className={s.main}>
                {menu.hours && <p className={`${s.hours} ${closed ? s.hoursClosed : ''}`}>{menu.hours.label}</p>}

                {menu.categories.map((cat) => (
                    <section key={cat.id} className={s.section} aria-labelledby={`cat-${cat.id}`}>
                        <h2 id={`cat-${cat.id}`} className={s.h2}>{cat.name}</h2>
                        <span className={s.bar} />
                        <ul className={s.list}>
                            {cat.products.map((p) => (
                                <li key={p.id}>
                                    <button type="button" className={s.item} disabled={!canOrder} onClick={() => setPicking({ product: p, cat })}>
                                        <span className={s.itemText}>
                                            <span className={s.itemName}>{p.name}</span>
                                            {p.description && <span className={s.itemDesc}>{p.description}</span>}
                                        </span>
                                        <span className={s.price}>{money(p.price)}</span>
                                        <span className={s.add} aria-hidden="true">+</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {cat.extras.length > 0 && (
                            <p className={s.extrasLine}><strong>Extras:</strong> {cat.extras.map((e) => `${e.name} +${money(e.price)}`).join(' · ')}</p>
                        )}
                    </section>
                ))}

                <footer className={s.foot}>
                    {menu.delivery && <p><strong>Servicio a domicilio</strong><br />Sin costo</p>}
                    <p className={s.footNote}>Pedidos únicamente por WhatsApp</p>
                </footer>

                <p className={s.powered}>
                    Este menú es gestionado por <strong>GastroOS</strong>.
                    <br />
                    ¿Quieres tu propio menú o gestionar tu restaurante?{' '}
                    <a className={s.poweredLink} href="https://gastroos.cloud/register" target="_blank" rel="noopener noreferrer">Haz clic aquí</a>
                </p>
            </main>

            {count > 0 && !checkout && (
                <div className={s.cartBar}>
                    <button type="button" className={s.cartBtn} onClick={() => setCheckout(true)}>
                        <span className={s.cartCount}>{count}</span>
                        <span>Ver mi pedido</span>
                        <strong>{money(total)}</strong>
                    </button>
                </div>
            )}

            {picking && (
                <ProductSheet
                    key={picking.product.id}
                    product={picking.product}
                    cat={picking.cat}
                    onClose={() => setPicking(null)}
                    onAdd={(l) => { addLine(l); setPicking(null) }}
                />
            )}

            {checkout && (
                <CheckoutSheet
                    menu={menu}
                    cart={cart}
                    byId={byId}
                    total={total}
                    lineTotal={lineTotal}
                    canOrder={canOrder}
                    setQty={(key, q) => setCart((c) => c.flatMap((l) => (l.key !== key ? [l] : q < 1 ? [] : [{ ...l, quantity: Math.min(20, q) }])))}
                    onClose={() => setCheckout(false)}
                />
            )}
        </div>
    )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
        document.addEventListener('keydown', onKey)
        const prev = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
    }, [onClose])
    return (
        <div className={s.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
            <div className={s.sheet} role="dialog" aria-modal="true" aria-label={title}>
                <div className={s.sheetHead}>
                    <h3 className={s.sheetTitle}>{title}</h3>
                    <button type="button" className={s.close} onClick={onClose} aria-label="Cerrar">×</button>
                </div>
                <div className={s.sheetBody}>{children}</div>
            </div>
        </div>
    )
}

function Stepper({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
    return (
        <span className={s.stepper}>
            <button type="button" onClick={() => onChange(Math.max(min - 1, value - 1))} aria-label="Quitar uno">−</button>
            <span aria-live="polite">{value}</span>
            <button type="button" onClick={() => onChange(Math.min(20, value + 1))} aria-label="Agregar uno">+</button>
        </span>
    )
}

function ProductSheet({ product, cat, onClose, onAdd }: { product: WebProduct; cat: WebCategory; onClose: () => void; onAdd: (l: Omit<Line, 'key'>) => void }) {
    const [qty, setQty] = useState(1)
    const [extraIds, setExtraIds] = useState<string[]>([])
    const [note, setNote] = useState('')
    const unit = product.price + cat.extras.filter((e) => extraIds.includes(e.id)).reduce((t, e) => t + e.price, 0)
    return (
        <Sheet title={product.name} onClose={onClose}>
            {product.description && <p className={s.muted}>{product.description}</p>}
            {cat.extras.length > 0 && (
                <fieldset className={s.fieldset}>
                    <legend className={s.legend}>Extras</legend>
                    {cat.extras.map((e) => (
                        <label key={e.id} className={s.check}>
                            <input type="checkbox" checked={extraIds.includes(e.id)} onChange={(ev) => setExtraIds((x) => (ev.target.checked ? [...x, e.id] : x.filter((i) => i !== e.id)))} />
                            <span>{e.name}</span>
                            <span className={s.checkPrice}>+{money(e.price)}</span>
                        </label>
                    ))}
                </fieldset>
            )}
            <label className={s.label} htmlFor="wm-note">Comentarios (opcional)</label>
            <input id="wm-note" className={s.input} maxLength={120} placeholder="Ej. sin cebolla, sin piña" value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
            <div className={s.sheetFoot}>
                <Stepper value={qty} onChange={setQty} />
                <button type="button" className={s.primary} onClick={() => onAdd({ productId: product.id, quantity: qty, extraIds, note })}>
                    Agregar · {money(unit * qty)}
                </button>
            </div>
        </Sheet>
    )
}

function CheckoutSheet({ menu, cart, byId, total, lineTotal, canOrder, setQty, onClose }: {
    menu: PublicMenu
    cart: Line[]
    byId: Map<string, { p: WebProduct; cat: WebCategory }>
    total: number
    lineTotal: (l: Line) => number
    canOrder: boolean
    setQty: (key: string, q: number) => void
    onClose: () => void
}) {
    const [service, setService] = useState<Service>(menu.pickup ? 'pickup' : 'delivery')
    const [placeId, setPlaceId] = useState(menu.places.length === 1 ? menu.places[0].id : '')
    const [name, setName] = useState('')
    const [address, setAddress] = useState('')
    const [reference, setReference] = useState('')
    const [payWith, setPayWith] = useState('')
    const [coords, setCoords] = useState<Coords | null>(null)
    const [trap, setTrap] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [sent, setSent] = useState<{ url: string; code: string } | null>(null)

    // Recuerda tus datos para la próxima vez.
    useEffect(() => {
        try {
            const v = JSON.parse(localStorage.getItem(SAVED) || '{}') as { name?: string; address?: string; reference?: string }
            if (v.name) setName(v.name)
            if (v.address) setAddress(v.address)
            if (v.reference) setReference(v.reference)
        } catch { /* sin datos guardados */ }
    }, [])

    const send = async () => {
        setError('')
        if (!canOrder) { setError('Por ahora no recibimos pedidos.'); return }
        if (name.trim().length < 2) { setError('Escribe tu nombre para anotar el pedido.'); return }
        if (service === 'pickup' && menu.places.length > 0 && !placeId) { setError('Elige dónde vas a recoger tu pedido.'); return }
        if (service === 'delivery' && address.trim().length < 5 && !coords) { setError('Escribe tu dirección o marca tu ubicación en el mapa.'); return }
        const pay = Number(payWith.replace(/[^0-9.]/g, ''))
        if (service === 'delivery' && payWith.trim() && Number.isFinite(pay) && pay > 0 && pay < total) { setError(`Con cuánto pagas debe ser al menos ${money(total)}.`); return }
        setBusy(true)
        try {
            const res = await fetch('/api/public/menu/order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    slug: menu.slug, service, placeId: service === 'pickup' ? placeId : undefined, name,
                    address: service === 'delivery' ? address : undefined, reference: service === 'delivery' ? reference : undefined,
                    lat: service === 'delivery' && coords ? coords.lat : null, lng: service === 'delivery' && coords ? coords.lng : null,
                    payWith: service === 'delivery' && payWith.trim() ? pay : null, website: trap,
                    items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity, extraIds: l.extraIds, note: l.note })),
                }),
            })
            const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; whatsappUrl?: string | null; code?: string } | null
            if (!res.ok || !data?.ok || !data.whatsappUrl || !data.code) { setError(data?.error || 'No se pudo enviar tu pedido. Intenta de nuevo.'); return }
            try { localStorage.setItem(SAVED, JSON.stringify({ name, address, reference })) } catch { /* sin almacenamiento */ }
            setSent({ url: data.whatsappUrl, code: data.code })
            window.location.href = data.whatsappUrl
        } catch {
            setError('Sin conexión. Revisa tu internet e intenta de nuevo.')
        } finally {
            setBusy(false)
        }
    }

    if (sent) {
        return (
            <Sheet title="Último paso" onClose={onClose}>
                <p className={s.lead}>Tu pedido ya está listo. <strong>Mándalo por WhatsApp</strong> para que lo recibamos.</p>
                <a className={s.whats} href={sent.url}>Enviar por WhatsApp</a>
                <p className={s.muted}>Se abrirá WhatsApp con un mensaje ya escrito (código {sent.code}). Solo toca «Enviar». Te contestamos con el resumen de tu pedido.</p>
            </Sheet>
        )
    }

    return (
        <Sheet title="Tu pedido" onClose={onClose}>
            <ul className={s.cartList}>
                {cart.map((l) => {
                    const f = byId.get(l.productId)
                    if (!f) return null
                    const ex = f.cat.extras.filter((e) => l.extraIds.includes(e.id)).map((e) => e.name)
                    return (
                        <li key={l.key} className={s.cartLine}>
                            <span className={s.cartLineText}>
                                <span className={s.itemName}>{f.p.name}</span>
                                {(ex.length > 0 || l.note) && <span className={s.itemDesc}>{[ex.length ? `Extras: ${ex.join(', ')}` : '', l.note].filter(Boolean).join(' · ')}</span>}
                            </span>
                            <Stepper value={l.quantity} min={0} onChange={(q) => setQty(l.key, q)} />
                            <span className={s.price}>{money(lineTotal(l))}</span>
                        </li>
                    )
                })}
            </ul>
            <div className={s.totalRow}><span>Total</span><strong>{money(total)}</strong></div>

            {menu.pickup && menu.delivery && (
                <div className={s.seg} role="radiogroup" aria-label="Cómo lo quieres">
                    <button type="button" role="radio" aria-checked={service === 'pickup'} className={service === 'pickup' ? s.segOn : ''} onClick={() => setService('pickup')}>Paso a recoger</button>
                    <button type="button" role="radio" aria-checked={service === 'delivery'} className={service === 'delivery' ? s.segOn : ''} onClick={() => setService('delivery')}>A domicilio</button>
                </div>
            )}

            {service === 'pickup' && menu.places.length > 0 && (
                <fieldset className={s.fieldset}>
                    <legend className={s.legend}>¿Dónde lo recoges?</legend>
                    {menu.places.map((p) => (
                        <label key={p.id} className={`${s.place} ${placeId === p.id ? s.placeOn : ''}`}>
                            <input type="radio" name="place" checked={placeId === p.id} onChange={() => setPlaceId(p.id)} />
                            <span><strong>{p.name}</strong>{p.info && <span className={s.itemDesc}>{p.info}</span>}</span>
                        </label>
                    ))}
                </fieldset>
            )}

            <label className={s.label} htmlFor="wm-name">A nombre de</label>
            <input id="wm-name" className={s.input} maxLength={30} autoComplete="given-name" placeholder="Tu nombre" value={name} onChange={(e) => setName(e.target.value)} />

            {service === 'delivery' && (
                <>
                    <label className={s.label} htmlFor="wm-addr">Dirección</label>
                    <input id="wm-addr" className={s.input} maxLength={200} autoComplete="street-address" placeholder="Calle, número y colonia" value={address} onChange={(e) => setAddress(e.target.value)} />
                    <label className={s.label} htmlFor="wm-ref">Referencias (opcional)</label>
                    <input id="wm-ref" className={s.input} maxLength={160} placeholder="Casa azul, frente a la tienda…" value={reference} onChange={(e) => setReference(e.target.value)} />
                    <span className={s.label}>Ubicación en el mapa (opcional)</span>
                    <LocationPicker value={coords} onChange={setCoords} />
                    <label className={s.label} htmlFor="wm-pay">¿Con cuánto vas a pagar? (opcional)</label>
                    <input id="wm-pay" className={s.input} inputMode="decimal" maxLength={7} placeholder="Ej. 200" value={payWith} onChange={(e) => setPayWith(e.target.value.replace(/[^0-9.]/g, ''))} />
                </>
            )}

            {/* Campo trampa para robots: las personas no lo ven. */}
            <input className={s.trap} tabIndex={-1} autoComplete="off" aria-hidden="true" value={trap} onChange={(e) => setTrap(e.target.value)} name="website" />

            {error && <p className={s.fieldError} role="alert">{error}</p>}
            <button type="button" className={s.whats} disabled={busy || !canOrder} onClick={send}>{busy ? 'Enviando…' : 'Enviar pedido por WhatsApp'}</button>
            <p className={s.muted}>Se abre WhatsApp con tu pedido ya escrito. Te confirmamos por ahí.</p>
        </Sheet>
    )
}
