'use client'

// Mi fila: la única pantalla del turno en «Food truck · Una persona».
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Button, ButtonLink } from '@/components/ui/Button'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { TruckBar, TruckNav } from '@/components/layout/TruckBar'
import { useDialog } from '@/lib/context/DialogContext'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { useTruckMode } from '@/lib/truck/mode'
import { queueSize, whoOf } from '@/lib/truck/queue'
import { clearOfflineCopies } from '../components/OfflineSupport'
import { PosDialogs } from '../pos/PosDialogs'
import { SyncStatus } from '../pos/SyncStatus'
import TicketPreview from '../pos/TicketPreview'
import { WaOrderInbox } from '../pos/WaOrderInbox'
import { useTruck, type Truck } from './useTruck'
import { Detail, QueueList, Reorder } from './Queue'
import { Sell } from './Sell'
import { Pay, Paid } from './Pay'

export default function TruckPage() {
    const { on, set } = useTruckMode()
    if (on === null) return <LoadingState label="Cargando…" />
    if (!on) {
        return (
            <EmptyState title="Food truck · Una persona"
                description="Toma pedidos, cobra, prepara, entrega y cierra la caja desde una sola pantalla. Solo cambia la forma de trabajar en este equipo: no toca ventas, turnos ni permisos, y puedes salir cuando quieras."
                actions={<Button variant="primary" size="lg" onClick={() => set(true)}>Usar este modo</Button>} />
        )
    }
    return <Station />
}

function Station() {
    const t = useTruck()
    const { pos } = t
    const router = useRouter()
    const { confirm } = useDialog()
    const logout = async () => {
        const unsent = (t.sync?.pending || 0) + (t.sync?.failed.length || 0)
        const ok = await confirm({
            title: 'Cerrar sesión',
            message: unsent > 0 ? `Hay ${unsent} cambios sin subir. Se quedan guardados en este equipo. ¿Salir de todos modos?` : '¿Salir de GastroOS en este equipo?',
            confirmText: 'Cerrar sesión', variant: 'danger',
        })
        if (!ok) return
        await clearOfflineCopies()
        await signOutHere(createClient())
        router.push('/login')
    }

    // Con la fila vacía, lo primero es la carta (una vez, al entrar).
    const opened = useRef(false)
    useEffect(() => {
        if (opened.current || pos.loading || pos.loadingOpenOrders || !t.restored || !pos.cashRegister) return
        const id = setTimeout(() => { opened.current = true; if (!t.all.length) t.newOrder() }, 600)
        return () => clearTimeout(id)
    })

    if (pos.loading) return <LoadingState label="Cargando tu fila…" />
    const inbox = pos.businessId ? (
        <WaOrderInbox variant="bar" supabase={pos.supabase} businessId={pos.businessId} branchId={pos.branchId} pickupPoints={pos.pickupPoints} onAccepted={pos.loadOpenOrders} />
    ) : null

    if (pos.noOfflineData || !pos.cashRegister || !t.canSell) {
        return (
            <div className="tk">
                <TruckBar right={inbox}><TruckNav onLogout={logout} /></TruckBar>
                {!t.canSell ? (
                    <EmptyState title="Falta un permiso" description="Para usar este modo necesitas tomar órdenes y manejar la caja. Pídeselo al dueño del negocio." />
                ) : pos.noOfflineData ? (
                    <EmptyState title="Sin conexión" description="Este equipo todavía no guardó la carta. Conéctalo una vez."
                        actions={<Button variant="primary" size="lg" onClick={() => pos.loadData()}>Reintentar</Button>} />
                ) : (
                    <EmptyState title="El turno está cerrado" description="Abre el turno con el efectivo que tienes en caja."
                        actions={<ButtonLink href="/dashboard/cash" variant="primary" size="lg">Abrir turno</ButtonLink>} />
                )}
            </div>
        )
    }

    const view = t.view
    const home = view === 'queue' || view === 'reorder'
    return (
        <div className={`tk tk--${view}${t.detailOpen ? ' is-detail' : ''}`}>
            <TruckBar right={<>
                <SyncStatus online={pos.online} variant="inline" />
                {inbox}
                {home && <button type="button" className="tk-bar__new" onClick={t.newOrder}>Nuevo pedido</button>}
            </>}>
                {home ? <TruckNav count={queueSize(t.queue)} onQueue={t.goQueue} onLogout={logout} /> : <Strip t={t} />}
            </TruckBar>
            {view === 'queue' && <div className="tk-split"><QueueList t={t} /><Detail t={t} /></div>}
            {view === 'reorder' && <Reorder t={t} />}
            {view === 'sell' && <Sell t={t} />}
            {view === 'pay' && <Pay t={t} />}
            {view === 'paid' && <Paid t={t} />}
            <PosDialogs pos={pos} />
            {pos.reprintOrder && <TicketPreview businessName={pos.businessName} {...pos.reprintOrder} />}
        </div>
    )
}

/** Mientras se toma o cobra: volver a la fila sin perder el borrador, y lo que está en curso. */
function Strip({ t }: { t: Truck }) {
    const cooking = t.queue.preparing
    const ready = t.queue.ready
    return (
        <>
            <button type="button" className="tk-bar__back" onClick={t.goQueue}>‹ Mi fila <span className="num">{queueSize(t.queue)}</span></button>
            <span className="tk-bar__now">
                {cooking.length > 0 && <button type="button" onClick={() => t.openDetail(cooking[0].id)}><em>Preparando</em> {whoOf(cooking[0])}{cooking.length > 1 ? ` y ${cooking.length - 1} más` : ''}</button>}
                {ready.length > 0 && <button type="button" onClick={() => t.openDetail(ready[0].id)}><em>Listos</em> {ready.slice(0, 2).map(whoOf).join(', ')}{ready.length > 2 ? ` y ${ready.length - 2} más` : ''}</button>}
            </span>
        </>
    )
}
