'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { pendingOps } from '@/lib/offline/outbox'
import { useTruckMode } from '@/lib/truck/mode'

type Row = { status: string; total_snapshot: number; payments: { amount: number; status: string; deleted_at: string | null }[] | null }

/**
 * Antes del corte: lo que queda por entregar, por cobrar y por subir. Solo informa y lleva a
 * resolverlo; el corte nunca cierra pedidos por su cuenta.
 */
export function ShiftPending({ businessId, branchId }: { businessId: string; branchId?: string }) {
    const supabase = useMemo(() => createClient(), [])
    const { on: truck } = useTruckMode()
    const [orders, setOrders] = useState<{ deliver: number; owed: number } | null>(null)
    const [unsynced, setUnsynced] = useState(0)

    useEffect(() => {
        let alive = true
        void pendingOps(businessId).then((ops) => { if (alive) setUnsynced(ops.length) })
        void (async () => {
            let query = supabase
                .from('orders')
                .select('status, total_snapshot, payments(amount, status, deleted_at)')
                .eq('business_id', businessId)
                .in('status', ['OPEN', 'IN_PREP', 'READY', 'DELIVERED'])
                .is('deleted_at', null)
            if (branchId) query = query.eq('branch_id', branchId)
            const { data, error } = await query
            if (!alive || error || !data) return
            const rows = data as Row[]
            const owes = (o: Row) => {
                const paid = (o.payments || []).filter((p) => p.status === 'paid' && !p.deleted_at).reduce((sum, p) => sum + Number(p.amount), 0)
                return Math.round(Number(o.total_snapshot) * 100) - Math.round(paid * 100) > 0
            }
            setOrders({ deliver: rows.filter((o) => o.status !== 'DELIVERED').length, owed: rows.filter(owes).length })
        })()
        return () => { alive = false }
    }, [supabase, businessId, branchId])

    const where = truck ? '/dashboard/truck' : '/dashboard/pos'
    const items = [
        { label: 'Por entregar', n: orders?.deliver, href: where },
        { label: 'Por cobrar', n: orders?.owed, href: where },
        { label: 'Por subir', n: unsynced, href: where },
    ]

    return (
        <ul className="shift-pending">
            {items.map((i) => (
                <li key={i.label}>
                    {i.n ? (
                        <Link href={i.href} className="shift-pending__item is-open"><span>{i.label}</span><strong className="tabular">{i.n}</strong></Link>
                    ) : (
                        <span className="shift-pending__item"><span>{i.label}</span><strong className="tabular">{i.n ?? '—'}</strong></span>
                    )}
                </li>
            ))}
        </ul>
    )
}
