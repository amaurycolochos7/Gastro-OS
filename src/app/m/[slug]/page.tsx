import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { adminConfigured } from '@/lib/supabase/admin'
import { loadPublicMenu } from '@/lib/web-menu/data'
import { MenuApp } from './MenuApp'

export const dynamic = 'force-dynamic'

/** Logos de marca de los negocios con menú en línea (el negocio aún no sube su logo desde la app). */
const BRAND_LOGOS: Record<string, string> = { burgerclub: '/brand/burgerclub-logo.jpg' }

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params
    const ctx = adminConfigured() ? await loadPublicMenu(slug) : null
    if (!ctx) return { title: 'Menú' }
    return {
        title: `Menú · ${ctx.menu.businessName}`,
        description: `Arma tu pedido de ${ctx.menu.businessName} y mándalo por WhatsApp.`,
        robots: { index: true, follow: true },
    }
}

export default async function PublicMenuPage({ params }: Props) {
    const { slug } = await params
    const ctx = adminConfigured() ? await loadPublicMenu(slug) : null
    if (!ctx) notFound()
    const menu = ctx.menu
    return <MenuApp menu={{ ...menu, logo: menu.logo || BRAND_LOGOS[menu.slug] || null }} />
}
