'use client'

import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import type { Map as LMap, Marker } from 'leaflet'
import s from './menu.module.css'

export type Coords = { lat: number; lng: number }

const DEFAULT_CENTER: Coords = { lat: 24.8091, lng: -107.394 }

/** Minimapa para marcar dónde entregar: se toca el mapa o se arrastra el pin; también «Usar mi ubicación». */
export function LocationPicker({ value, onChange }: { value: Coords | null; onChange: (c: Coords | null) => void }) {
    const box = useRef<HTMLDivElement>(null)
    const map = useRef<LMap | null>(null)
    const pin = useRef<Marker | null>(null)
    const leaf = useRef<typeof import('leaflet') | null>(null)
    const cb = useRef(onChange)
    const [ready, setReady] = useState(false)
    const [msg, setMsg] = useState('')
    useEffect(() => { cb.current = onChange }, [onChange])

    // Crea el mapa una sola vez (Leaflet solo existe en el navegador).
    useEffect(() => {
        let dead = false
        void import('leaflet').then((L) => {
            if (dead || !box.current || map.current) return
            leaf.current = L
            const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(value || DEFAULT_CENTER, value ? 17 : 12)
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(m)
            m.on('click', (e) => cb.current({ lat: e.latlng.lat, lng: e.latlng.lng }))
            map.current = m
            setReady(true)
        })
        return () => { dead = true; map.current?.remove(); map.current = null; pin.current = null }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- se crea una vez; el valor inicial solo centra
    }, [])

    // El pin sigue al valor.
    useEffect(() => {
        const L = leaf.current, m = map.current
        if (!ready || !L || !m) return
        if (!value) { pin.current?.remove(); pin.current = null; return }
        if (!pin.current) {
            const icon = L.divIcon({ className: s.pinWrap, html: `<span class="${s.pin}"></span>`, iconSize: [30, 40], iconAnchor: [15, 38] })
            pin.current = L.marker(value, { draggable: true, icon }).addTo(m)
            pin.current.on('dragend', () => { const p = pin.current!.getLatLng(); cb.current({ lat: p.lat, lng: p.lng }) })
        } else pin.current.setLatLng(value)
        m.panTo(value)
    }, [value, ready])

    const locate = () => {
        setMsg('')
        if (!navigator.geolocation) { setMsg('Tu navegador no permite ubicarte. Toca el mapa para marcar el punto.'); return }
        navigator.geolocation.getCurrentPosition(
            (p) => { onChange({ lat: p.coords.latitude, lng: p.coords.longitude }); map.current?.setZoom(17) },
            () => setMsg('No pudimos obtener tu ubicación. Toca el mapa para marcar el punto.'),
            { enableHighAccuracy: true, timeout: 12_000 },
        )
    }

    return (
        <div className={s.map}>
            <div ref={box} className={s.mapBox} role="application" aria-label="Mapa para marcar dónde entregar" />
            <div className={s.mapBar}>
                <button type="button" className={s.linkBtn} onClick={locate}>Usar mi ubicación</button>
                {value && <button type="button" className={s.linkBtn} onClick={() => onChange(null)}>Quitar pin</button>}
                <span className={s.mapHint}>{value ? 'Ubicación marcada. Puedes arrastrar el pin.' : 'Toca el mapa para marcar tu casa (opcional).'}</span>
            </div>
            {msg && <p className={s.fieldError} role="alert">{msg}</p>}
        </div>
    )
}
