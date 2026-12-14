// Menú público del negocio: solo servidor (cliente de servicio). Lo que se ve es lo mismo que ofrece el bot de WhatsApp
// (productos apagados, categorías apagadas y horario), para no vender algo que hoy no hay.
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone, toWhatsApp } from '@/lib/whatsapp/phone'
import { loadMenu } from '@/lib/whatsapp/chatbot/menu'
import { botSettingsFromRow, type BotSettings } from '@/lib/whatsapp/chatbot/types'
import { scheduleStatus } from '@/lib/whatsapp/chatbot/schedule'
import type { PublicMenu, WebCategory, WebPlace } from './types'

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

export type MenuContext = {
    businessId: string
    settings: BotSettings
    menu: PublicMenu
    /** Sucursales/lugares con su id real (para guardar la sucursal elegida). */
    placeBranch: Map<string, { branchId: string | null; name: string; info: string }>
}

/** Carga el menú de una dirección pública. null si no existe o el menú en línea está apagado. */
export async function loadPublicMenu(slugRaw: string): Promise<MenuContext | null> {
    const slug = String(slugRaw || '').toLowerCase().trim()
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) return null
    const db = createAdminClient()
    const { data: biz } = await db.from('businesses').select('id, name, logo_url, deleted_at').eq('menu_slug', slug).maybeSingle()
    if (!biz || biz.deleted_at) return null
    const businessId = biz.id as string
    const { data: srow } = await db.from('wa_settings').select('*').eq('business_id', businessId).maybeSingle()
    if (!srow || srow.web_menu_enabled !== true) return null
    const settings = botSettingsFromRow(srow)

    const [menu, { data: extras }, { data: branches }] = await Promise.all([
        loadMenu(db, businessId, settings),
        db.from('product_extras').select('id, category_id, name, price, position').eq('business_id', businessId).eq('active', true).is('deleted_at', null).order('position'),
        db.from('branches').select('id, name, position').eq('business_id', businessId).eq('active', true).order('position'),
    ])

    const categories: WebCategory[] = menu.categories.map(c => ({
        id: c.id ?? 'otros',
        name: c.name,
        products: c.products.map(p => ({ id: p.id, name: p.name, price: p.price, description: p.description })),
        extras: (extras || []).filter(e => e.category_id === c.id).map(e => ({ id: e.id as string, name: String(e.name), price: Math.round(Number(e.price) * 100) / 100 })),
    })).filter(c => c.products.length > 0)

    // Lugares para recoger: las sucursales (si hay varias) con la descripción del punto que se llame parecido; si no,
    // los puntos de recoger que ya tenga configurados el negocio.
    const points = settings.pickupPoints
    const placeBranch: MenuContext['placeBranch'] = new Map()
    const places: WebPlace[] = []
    if ((branches || []).length > 1) {
        for (const b of branches || []) {
            const bn = norm(String(b.name))
            const pt = points.find(p => { const pn = norm(p.name); return pn && (bn.includes(pn) || pn.includes(bn)) })
            if (pt && !pt.open) continue
            const place = { id: b.id as string, name: String(b.name), info: pt?.description || '' }
            places.push(place)
            placeBranch.set(place.id, { branchId: b.id as string, name: place.name, info: place.info })
        }
    } else {
        for (const p of points.filter(x => x.open)) {
            places.push({ id: p.id, name: p.name, info: p.description })
            placeBranch.set(p.id, { branchId: null, name: p.name, info: p.description })
        }
    }

    const st = scheduleStatus(settings.schedule)
    const hours: PublicMenu['hours'] = st.kind === 'always' ? null
        : st.kind === 'open' ? { open: true, label: `Abierto hasta las ${st.untilLabel}` }
        : st.kind === 'closed' ? { open: false, label: `Abrimos ${st.whenLabel}` }
        : { open: false, label: 'Por ahora no estamos recibiendo pedidos' }

    const phone = normalizePhone(srow.linked_phone as string | null)
    return {
        businessId, settings, placeBranch,
        menu: {
            slug, businessName: String(biz.name), logo: (biz.logo_url as string | null) || null,
            whatsapp: phone ? toWhatsApp(phone) : null,
            delivery: settings.delivery, pickup: settings.pickup && (places.length > 0 || points.length === 0),
            places, categories, hours,
        },
    }
}
