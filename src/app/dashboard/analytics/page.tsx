import { redirect } from 'next/navigation'

/** La analítica se unió a Reportes (con selector de periodo). Se conserva la ruta por los accesos guardados. */
export default function AnalyticsRedirect() {
    redirect('/dashboard/reports')
}
