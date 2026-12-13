'use client'

import { Select } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { useBusiness } from '@/lib/context/BusinessContext'

/**
 * Sucursal en la que se trabaja. Con acceso a varias: selector (cambiar recarga la pantalla).
 * Limitado a una: solo muestra cuál es. Negocios de una sola sucursal: no muestra nada.
 */
export function BranchSwitcher() {
    const { branches, branchId, branchName, canSwitchBranch, switchBranch } = useBusiness()
    if (!branchId || branches.length < 2 && !canSwitchBranch) return null
    if (!canSwitchBranch) {
        return (
            <div className="app-branch app-branch--fixed" title="Tu sucursal">
                <Icon name="store" size={16} />
                <span className="app-branch__name">{branchName}</span>
            </div>
        )
    }
    return (
        <div className="app-branch">
            <label className="app-branch__label" htmlFor="branch-switcher">Sucursal</label>
            <Select id="branch-switcher" value={branchId} onChange={(e) => { if (e.target.value !== branchId) switchBranch(e.target.value) }}>
                {branches.filter((b) => b.active || b.id === branchId).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}{b.active ? '' : ' (archivada)'}</option>
                ))}
            </Select>
        </div>
    )
}
