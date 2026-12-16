import { redirect } from 'next/navigation'

// La pantalla aparte del food truck ya no existe: se vende en el Punto de venta.
export default function TruckRedirect() {
    redirect('/dashboard/pos')
}
