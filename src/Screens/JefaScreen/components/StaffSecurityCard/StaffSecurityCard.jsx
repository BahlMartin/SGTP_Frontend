import React from 'react'
import { ShieldCheck, ShieldAlert, Lock, Unlock, AlertCircle, CheckCircle2 } from 'lucide-react'
import StaffSearchInput from '../StaffSearchInput/StaffSearchInput'
import { useStaffSearchFilter } from '../../hooks/useStaffSearchFilter'
import './StaffSecurityCard.css'

function getStaffSecurityPermissions(currentUserRole, currentUserId, staffMember) {
  const actorRole = String(currentUserRole || '').trim().toLowerCase()
  const targetRole = String(staffMember?.rol || '').trim().toLowerCase()
  const targetId = staffMember?.id_personal ?? staffMember?.id ?? null
  const isSelf = Boolean(
    currentUserId != null &&
      targetId != null &&
      Number(currentUserId) === Number(targetId)
  )

  if (isSelf) {
    return {
      isSelf: true,
      actorRole,
      targetRole,
      canUnlock: false,
      canLock: false
    }
  }

  if (actorRole === 'admin') {
    return {
      isSelf: false,
      actorRole,
      targetRole,
      canUnlock: true,
      canLock: true
    }
  }

  if (actorRole === 'jefa') {
    const isAllowedTarget = targetRole !== 'admin' && targetRole !== 'jefa'
    return {
      isSelf: false,
      actorRole,
      targetRole,
      canUnlock: isAllowedTarget,
      canLock: isAllowedTarget
    }
  }

  if (actorRole === 'secretaria') {
    const isOperationalTarget = targetRole === 'admision' || targetRole === 'box'
    return {
      isSelf: false,
      actorRole,
      targetRole,
      canUnlock: isOperationalTarget,
      canLock: false
    }
  }

  return {
    isSelf: false,
    actorRole,
    targetRole,
    canUnlock: false,
    canLock: false
  }
}

export default function StaffSecurityCard({
  staffList = [],
  currentUserRole = '',
  currentUserId = null,
  onUnlockStaff,
  onLockStaff
}) {
  const {
    searchTerm,
    setSearchTerm,
    clearSearch,
    filteredStaff,
    totalCount: totalCuentas
  } = useStaffSearchFilter(staffList)

  const cuentasBloqueadas = staffList
    .filter((s) => s?.rol !== 'Admin')
    .filter((s) => !s.activo || (s.cant_intentos || 0) >= 3).length
  const cuentasActivas = totalCuentas - cuentasBloqueadas

  const handleToggleLock = (staffMember) => {
    const isLocked = !staffMember.activo || (staffMember.cant_intentos || 0) >= 3
    const perms = getStaffSecurityPermissions(currentUserRole, currentUserId, staffMember)

    if (isLocked) {
      if (perms.canUnlock && onUnlockStaff) {
        onUnlockStaff(staffMember.id)
      }
    } else if (perms.canLock) {
      const confirmacion = window.confirm(
        `¿Confirmas el bloqueo de seguridad para la cuenta de "${staffMember.nombre}"?\nEl colaborador no podrá iniciar sesión hasta que sea desbloqueado.`
      )
      if (confirmacion && onLockStaff) {
        onLockStaff(staffMember.id)
      }
    }
  }

  return (
    <div className="jefa-screen__security-card">
      <div className="jefa-screen__security-header">
        <div className="jefa-screen__security-title-wrap">
          <ShieldCheck className="jefa-screen__security-icon" />
          <div>
            <h3 className="jefa-screen__security-title">Control de Acceso y Seguridad de Cuentas</h3>
            <p className="jefa-screen__security-subtitle">
              Auditoría de credenciales, control de intentos fallidos y bloqueo asistencial
            </p>
          </div>
        </div>

        <div className="jefa-screen__security-stats">
          <span className="jefa-screen__stat-chip jefa-screen__stat-chip--active" title="Cuentas habilitadas">
            <CheckCircle2 className="jefa-screen__stat-icon" />
            {cuentasActivas} Activas
          </span>
          <span className="jefa-screen__stat-chip jefa-screen__stat-chip--locked" title="Cuentas bloqueadas">
            <ShieldAlert className="jefa-screen__stat-icon" />
            {cuentasBloqueadas} Bloqueadas
          </span>
        </div>
      </div>

      <StaffSearchInput
        value={searchTerm}
        onChange={setSearchTerm}
        onClear={clearSearch}
        placeholder="Buscar personal por nombre, matrícula o rol..."
      />

      <div className="jefa-screen__security-table-wrap">
        <table className="jefa-screen__security-table">
          <thead>
            <tr>
              <th>Personal / Matrícula</th>
              <th>Rol</th>
              <th>Intentos hasta Bloqueo</th>
              <th>Estado</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {filteredStaff.map((staffMember) => {
              const intentosFallidos = Number(staffMember.cant_intentos || 0)
              const maxIntentos = 3
              const intentosRestantes = Math.max(0, maxIntentos - intentosFallidos)
              const isLocked = !staffMember.activo || intentosFallidos >= maxIntentos

              // Determinar etiquetas y estilos de estado
              let statusLabel = 'Habilitada'
              let statusClass = 'jefa-screen__security-status--active'
              let dotClass = 'jefa-screen__status-dot--active'

              if (isLocked) {
                statusLabel = intentosFallidos >= maxIntentos ? 'Bloqueada por intentos' : 'Bloqueada administrativamente'
                statusClass = 'jefa-screen__security-status--locked'
                dotClass = 'jefa-screen__status-dot--inactive'
              } else if (intentosRestantes === 1) {
                statusLabel = 'Riesgo de bloqueo'
                statusClass = 'jefa-screen__security-status--warning'
                dotClass = 'jefa-screen__status-dot--outside'
              }

              // Restricción jerárquica coherente con el backend:
              // - Admin: todos salvo su propia cuenta
              // - Jefa: no puede bloquear ni desbloquear Admin/Jefa ni su propia cuenta
              // - Secretaria: solo puede desbloquear Admision/Box (nunca bloquear ni tocar Jefa/Admin/Secretaria)
              const perms = getStaffSecurityPermissions(currentUserRole, currentUserId, staffMember)
              const isSecretary = perms.actorRole === 'secretaria'
              const isProtectedRole = perms.targetRole === 'admin' || perms.targetRole === 'jefa'
              const isNonOperationalForSecretary =
                isSecretary && perms.targetRole !== 'admision' && perms.targetRole !== 'box'
              const canToggle = isLocked ? perms.canUnlock : perms.canLock

              let restrictedTitle = 'No tenés permisos para operar sobre esta cuenta'
              let restrictedLabel = 'Protegida'
              if (perms.isSelf) {
                restrictedTitle = 'No puedes bloquear ni desbloquear tu propia cuenta'
              } else if (isNonOperationalForSecretary) {
                restrictedTitle = 'Secretaría solo puede desbloquear cuentas de Admisión o Box'
              } else if (isProtectedRole) {
                restrictedTitle = 'Cuenta de nivel superior protegida'
              } else if (isSecretary && !isLocked) {
                restrictedTitle = 'Secretaría solo puede desbloquear cuentas bloqueadas'
                restrictedLabel = 'Solo desbloqueo'
              }

              return (
                <tr key={staffMember.id} className={isLocked ? 'jefa-screen__security-row--locked' : ''}>
                  {/* Columna 1: Personal / Matrícula */}
                  <td className="jefa-screen__security-person">
                    <span className="jefa-screen__security-name">{staffMember.nombre}</span>
                    <span className="jefa-screen__security-mat">
                      Matrícula: {staffMember.matricula || 'No informada'}
                    </span>
                  </td>

                  {/* Columna 2: Rol */}
                  <td>
                    <span className={`jefa-screen__security-role jefa-screen__security-role--${staffMember.rol?.toLowerCase()}`}>
                      {staffMember.rol}
                    </span>
                  </td>

                  {/* Columna 3: Intentos hasta Bloqueo */}
                  <td className="jefa-screen__security-attempts-col">
                    <div className="jefa-screen__security-attempts-wrap">
                      <div className="jefa-screen__attempts-bar" title={`${intentosFallidos} de ${maxIntentos} intentos utilizados`}>
                        {[...Array(maxIntentos)].map((_, idx) => {
                          const used = idx < intentosFallidos
                          return (
                            <span
                              key={idx}
                              className={`jefa-screen__attempt-slot ${
                                used
                                  ? isLocked
                                    ? 'jefa-screen__attempt-slot--danger'
                                    : 'jefa-screen__attempt-slot--used'
                                  : 'jefa-screen__attempt-slot--free'
                              }`}
                            />
                          )
                        })}
                      </div>
                      <span className={`jefa-screen__attempts-text ${
                        isLocked
                          ? 'jefa-screen__attempts-text--danger'
                          : intentosRestantes === 1
                            ? 'jefa-screen__attempts-text--warning'
                            : ''
                      }`}>
                        {isLocked ? (
                          '0 restantes (Límite alcanzado)'
                        ) : (
                          `${intentosRestantes} ${intentosRestantes === 1 ? 'restante' : 'restantes'} (${intentosFallidos}/${maxIntentos})`
                        )}
                      </span>
                    </div>
                  </td>

                  {/* Columna 4: Flag de Estado */}
                  <td>
                    <div className="jefa-screen__security-status-badge-wrap">
                      <span
                        className={`jefa-screen__status-dot ${dotClass}`}
                        role="img"
                        aria-label={statusLabel}
                      />
                      <span className={`jefa-screen__security-status-badge ${statusClass}`}>
                        {statusLabel}
                      </span>
                    </div>
                  </td>

                  {/* Columna 5: Botón Bloquear / Desbloquear */}
                  <td className="jefa-screen__security-actions">
                    {canToggle ? (
                      isLocked ? (
                        <button
                          className="jefa-screen__btn-sec-action jefa-screen__btn-sec-action--unlock"
                          title="Desbloquear acceso para este colaborador"
                          aria-label={`Desbloquear a ${staffMember.nombre}`}
                          onClick={() => handleToggleLock(staffMember)}
                        >
                          <Unlock className="jefa-screen__btn-sec-icon" />
                          <span>Desbloquear</span>
                        </button>
                      ) : (
                        <button
                          className="jefa-screen__btn-sec-action jefa-screen__btn-sec-action--lock"
                          title="Bloquear preventivamente la cuenta de este colaborador"
                          aria-label={`Bloquear a ${staffMember.nombre}`}
                          onClick={() => handleToggleLock(staffMember)}
                        >
                          <Lock className="jefa-screen__btn-sec-icon" />
                          <span>Bloquear</span>
                        </button>
                      )
                    ) : (
                      <span
                        className="jefa-screen__security-restricted"
                        title={restrictedTitle}
                      >
                        {restrictedLabel}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}

            {filteredStaff.length === 0 && (
              <tr>
                <td className="jefa-screen__empty-row" colSpan={5}>
                  <div className="jefa-screen__security-empty">
                    <AlertCircle className="jefa-screen__security-empty-icon" />
                    <span>No se encontró personal con los filtros indicados.</span>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
