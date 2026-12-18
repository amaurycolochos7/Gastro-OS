'use client'

// Datos del cliente de la orden: nombre o mesa, teléfono (y si tiene WhatsApp), domicilio y
// clientes frecuentes.
import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { isOnline, withTimeout } from '@/lib/offline/net'
import { searchCustomersLocal } from '@/lib/offline/pos-cache'
import { ADDRESS_COLUMNS, orderReference } from '@/lib/customers'
import { recentAddresses, type CustomerHit } from './model'

export function useCustomer({ supabase, businessId, editing }: { supabase: SupabaseClient; businessId: string; editing: boolean }) {
    const [tableNumber, setTableNumber] = useState('')
    // Teléfono del cliente (opcional). Si se pone, le llegan los avisos del pedido por WhatsApp.
    const [customerPhone, setCustomerPhone] = useState('')
    // WhatsApp: ¿está conectado? y ¿el teléfono escrito tiene WhatsApp? (avisa de números mal escritos
    // ANTES de guardar: un dígito mal puesto dejaba al cliente sin resumen ni aviso de "en camino").
    const [waState, setWaState] = useState<{ enabled: boolean; connected: boolean } | null>(null)
    const [waNumber, setWaNumber] = useState<{ phone: string; status: 'checking' | 'yes' | 'no' | 'unknown' } | null>(null)
    // Clientes frecuentes (tabla customers): al escribir nombre o teléfono se sugieren.
    const [custHits, setCustHits] = useState<CustomerHit[]>([])
    const [custSearchFor, setCustSearchFor] = useState<'name' | 'phone' | null>(null)
    const [selectedCustomer, setSelectedCustomer] = useState<CustomerHit | null>(null)
    const [addrChoice, setAddrChoice] = useState<number | 'new'>('new')
    const [deliveryAddress, setDeliveryAddress] = useState('')
    const [deliveryReference, setDeliveryReference] = useState('')
    const [payWith, setPayWith] = useState('')
    const [showAllAddresses, setShowAllAddresses] = useState(false)
    // Lo que se llenó solo al reconocer el teléfono: si cambian el número, se quita (no lo que escribió el cajero).
    const filled = useRef<{ phone: string; name: string; address: string; reference: string } | null>(null)

    // Estado de WhatsApp: al abrir y cada 2 min (si se desconecta, el POS lo avisa).
    useEffect(() => {
        const load = () => fetch('/api/whatsapp/state', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d) setWaState({ enabled: !!d.enabled, connected: !!d.connected }) })
            .catch(() => undefined)
        const first = setTimeout(load, 0)
        const t = setInterval(load, 120_000)
        return () => { clearTimeout(first); clearInterval(t) }
    }, [])

    // Búsqueda mientras se escribe el nombre (≥2 letras) o el teléfono (≥4 dígitos).
    useEffect(() => {
        if (!custSearchFor || editing || !businessId) return
        const raw = custSearchFor === 'name' ? tableNumber.trim() : customerPhone.replace(/\D/g, '')
        const valid = custSearchFor === 'name' ? raw.length >= 2 && !/^(mesa\s*)?#?\d+$/i.test(raw) : raw.length >= 4
        const t = setTimeout(async () => {
            if (!valid) { setCustHits([]); return }
            let hits: CustomerHit[] | null = null
            if (isOnline()) {
                const safe = raw.replace(/[%,()*\\:."']/g, ' ').trim()
                let q = supabase.from('customers')
                    .select(`id, name, phone, orders_count, customer_addresses(${ADDRESS_COLUMNS})`)
                    .eq('business_id', businessId)
                    .order('last_order_at', { ascending: false })
                    .limit(6)
                q = custSearchFor === 'name' ? q.ilike('name', `%${safe}%`) : q.like('phone', `%${safe}%`)
                try {
                    const { data, error } = await withTimeout(q, 6000)
                    if (!error) hits = ((data as unknown) as CustomerHit[]) ?? []
                } catch { /* sin conexión: copia local */ }
            }
            // Sin internet: clientes guardados en el dispositivo
            if (!hits) hits = await searchCustomersLocal(businessId, custSearchFor, raw)
            setCustHits(hits)
        }, 220)
        return () => clearTimeout(t)
    }, [custSearchFor, tableNumber, customerPhone, businessId, editing, supabase])

    // ¿El teléfono escrito tiene WhatsApp? Se pregunta 0.5 s después de dejar de escribir.
    const typedPhone = normalizePhone(customerPhone)
    const waEnabled = !!waState?.enabled
    useEffect(() => {
        if (!typedPhone || !waEnabled) return
        const t = setTimeout(async () => {
            setWaNumber({ phone: typedPhone, status: 'checking' })
            try {
                const r = await fetch(`/api/whatsapp/state?phone=${typedPhone}`, { cache: 'no-store' })
                const d = r.ok ? await r.json() : null
                if (d && typeof d.connected === 'boolean') setWaState({ enabled: !!d.enabled, connected: d.connected })
                setWaNumber({ phone: typedPhone, status: (d?.number as 'yes' | 'no' | 'unknown') ?? 'unknown' })
            } catch {
                setWaNumber({ phone: typedPhone, status: 'unknown' })
            }
        }, 500)
        return () => clearTimeout(t)
    }, [typedPhone, waEnabled])

    // Teléfono completo de un cliente guardado: aparece sin tocar nada (sin pisar lo ya escrito).
    useEffect(() => {
        const t = setTimeout(() => {
            const f = filled.current
            if (f && f.phone !== typedPhone) {
                filled.current = null
                setTableNumber((v) => (v === f.name ? '' : v))
                setDeliveryAddress((v) => (v === f.address ? '' : v))
                setDeliveryReference((v) => (v === f.reference ? '' : v))
                setSelectedCustomer(null); setAddrChoice('new')
            }
            if (!typedPhone || editing || selectedCustomer) return
            const hit = custHits.find((h) => h.phone === typedPhone)
            if (!hit) return
            const a = recentAddresses(hit)[0]
            const useAddress = !!a && !deliveryAddress.trim() && !deliveryReference.trim()
            const name = !tableNumber.trim() ? hit.name ?? '' : ''
            filled.current = { phone: typedPhone, name, address: useAddress ? a.address : '', reference: useAddress ? orderReference(a) : '' }
            setSelectedCustomer(hit); setCustHits([]); setCustSearchFor(null)
            if (name) setTableNumber(name)
            if (useAddress) { setAddrChoice(0); setDeliveryAddress(a.address); setDeliveryReference(orderReference(a)) }
        }, 0)
        return () => clearTimeout(t)
    }, [typedPhone, custHits, editing, selectedCustomer, tableNumber, deliveryAddress, deliveryReference])

    const clearSuggestions = () => { filled.current = null; setSelectedCustomer(null); setCustHits([]); setCustSearchFor(null); setAddrChoice('new') }
    const resetDeliveryFields = () => { setDeliveryAddress(''); setDeliveryReference(''); setPayWith(''); clearSuggestions() }

    /** Elegir un cliente sugerido: llena nombre, teléfono y su dirección más reciente. */
    const pickCustomer = (c: CustomerHit) => {
        filled.current = null
        setTableNumber(c.name ?? '')
        setCustomerPhone(c.phone ? formatPhone(c.phone) : '')
        setSelectedCustomer(c)
        setCustHits([]); setCustSearchFor(null)
        const addrs = recentAddresses(c)
        if (addrs.length) {
            setAddrChoice(0); setDeliveryAddress(addrs[0].address); setDeliveryReference(orderReference(addrs[0]))
        } else {
            setAddrChoice('new')
        }
    }

    const chooseAddress = (i: number | 'new') => {
        setAddrChoice(i)
        if (i === 'new') { setDeliveryAddress(''); setDeliveryReference(''); return }
        const a = recentAddresses(selectedCustomer)[i]
        if (a) { setDeliveryAddress(a.address); setDeliveryReference(orderReference(a)) }
    }

    return {
        tableNumber, setTableNumber, customerPhone, setCustomerPhone, typedPhone, waState, waNumber,
        custHits, setCustHits, custSearchFor, setCustSearchFor, selectedCustomer, setSelectedCustomer, addrChoice,
        deliveryAddress, setDeliveryAddress, deliveryReference, setDeliveryReference, payWith, setPayWith,
        showAllAddresses, setShowAllAddresses, clearSuggestions, resetDeliveryFields, pickCustomer, chooseAddress,
    }
}
