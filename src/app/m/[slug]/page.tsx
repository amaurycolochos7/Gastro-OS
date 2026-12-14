import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { adminConfigured } from '@/lib/supabase/admin'
import { loadPublicMenu } from '@/lib/web-menu/data'
import { MenuApp } from './MenuApp'

export const dynamic = 'force-dynamic'

/** Logos de marca de los negocios con menú en línea (el negocio aún no sube su logo desde la app). */
const BRAND_LOGOS: Record<string, string> = { burgerclub: '/brand/burgerclub-logo.jpg' }
/** Imagen de la vista previa al compartir el enlace (WhatsApp, Facebook…): 1200×630. */
const BRAND_PREVIEWS: Record<string, string> = { burgerclub: '/brand/burgerclub-og.jpg' }

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params
    const ctx = adminConfigured() ? await loadPublicMenu(slug) : null
    if (!ctx) return { title: 'Menú' }
    // La vista previa necesita direcciones absolutas: se arman con el dominio por el que entró el cliente.
    const h = await headers()
    const host = h.get('x-forwarded-host') || h.get('host') || 'gastroos.cloud'
    const base = new URL(`https://${host.split(',')[0].trim()}`)
    const logo = ctx.menu.logo || BRAND_LOGOS[ctx.menu.slug] || null
    const preview = BRAND_PREVIEWS[ctx.menu.slug] || logo
    const title = `Menú · ${ctx.menu.businessName}`
    const description = `Arma tu pedido de ${ctx.menu.businessName} y mándalo por WhatsApp.`
    return {
        metadataBase: base,
        title,
        description,
        robots: { index: true, follow: true },
        icons: logo ? { icon: logo, apple: logo } : undefined,
        openGraph: {
            type: 'website', title, description, siteName: ctx.menu.businessName, locale: 'es_MX',
            images: preview ? [{ url: preview, width: BRAND_PREVIEWS[ctx.menu.slug] ? 1200 : 512, height: BRAND_PREVIEWS[ctx.menu.slug] ? 630 : 512, alt: `Logo de ${ctx.menu.businessName}` }] : undefined,
        },
        twitter: { card: 'summary_large_image', title, description, images: preview ? [preview] : undefined },
    }
}

export default async function PublicMenuPage({ params }: Props) {
    const { slug } = await params
    const ctx = adminConfigured() ? await loadPublicMenu(slug) : null
    if (!ctx) notFound()
    const menu = ctx.menu
    return <MenuApp menu={{ ...menu, logo: menu.logo || BRAND_LOGOS[menu.slug] || null }} />
}
