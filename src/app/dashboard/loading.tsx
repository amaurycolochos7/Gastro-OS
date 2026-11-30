/**
 * Se muestra al instante al tocar un módulo del menú mientras el servidor
 * prepara la página (antes la pantalla se quedaba "congelada" sin respuesta).
 */
export default function DashboardLoading() {
    return (
        <div className="dashboard-loading" role="status" aria-label="Cargando">
            <span className="dashboard-loading-spinner" />
        </div>
    )
}
