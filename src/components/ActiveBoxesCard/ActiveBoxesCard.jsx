import React, { useEffect, useState, useMemo } from 'react'
import {
  Tv,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Accessibility,
  UserX,
  Power,
  Activity,
  PauseCircle,
  Filter,
  ChevronDown
} from 'lucide-react'
import { useBox } from '../../context/BoxContext'
import './ActiveBoxesCard.css'

export default function ActiveBoxesCard({
  canToggleStatus = true,
  onNotice = () => {},
  onSelectStaff = null,
  actionSlot = null
}) {
  const {
    boxes = [],
    boxesLoading = false,
    boxesError = '',
    changeBoxStatus,
    refreshBoxes
  } = useBox()

  const [isUpdatingBox, setIsUpdatingBox] = useState(null)
  const [statusFilter, setStatusFilter] = useState('all') // 'all' | 'disponible' | 'en atencion' | 'en pausa' | 'fuera de servicio'

  // Auto-refresco periódico desactivado para probar WebSocket en tiempo real
  /*
  useEffect(() => {
    const timer = setInterval(() => {
      refreshBoxes().catch((err) => {
        console.error('Error al autorefrescar boxes:', err)
      })
    }, 12000)

    return () => clearInterval(timer)
  }, [refreshBoxes])
  */

  const normalizeStatus = (estadoValue) => {
    return String(estadoValue || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
  }

  // Ordenar boxes de forma ascendente por número
  const orderedBoxes = useMemo(() => {
    return [...boxes].sort(
      (a, b) => Number(a.numero) - Number(b.numero)
    )
  }, [boxes])

  // Contadores para el filtro
  const counts = useMemo(() => {
    let disponibles = 0
    let atencion = 0
    let pausa = 0
    let fuera = 0

    for (const b of orderedBoxes) {
      const statusNorm = normalizeStatus(b.estado)
      if (statusNorm === 'disponible') disponibles++
      else if (statusNorm === 'en atencion') atencion++
      else if (statusNorm === 'en pausa') pausa++
      else fuera++
    }

    return { disponibles, atencion, pausa, fuera, total: orderedBoxes.length }
  }, [orderedBoxes])

  // Filtrar boxes según la opción seleccionada
  const filteredBoxes = useMemo(() => {
    if (statusFilter === 'all') return orderedBoxes
    return orderedBoxes.filter((b) => {
      const statusNorm = normalizeStatus(b.estado)
      if (statusFilter === 'disponible') return statusNorm === 'disponible'
      if (statusFilter === 'en atencion') return statusNorm === 'en atencion'
      if (statusFilter === 'en pausa') return statusNorm === 'en pausa'
      if (statusFilter === 'fuera de servicio') {
        return statusNorm === 'fuera de servicio'
      }
      return true
    })
  }, [orderedBoxes, statusFilter])

  // Conmutar estado de box entre 'Disponible' y 'Fuera de servicio' (solo habilitado si canToggleStatus=true)
  const handleToggleBoxStatus = async (box) => {
    if (!canToggleStatus) return

    const boxNumero = Number(box.numero)
    const currentStatus = box.estado || 'Disponible'
    const newStatus = currentStatus === 'Fuera de servicio' ? 'Disponible' : 'Fuera de servicio'

    setIsUpdatingBox(boxNumero)
    try {
      await changeBoxStatus(boxNumero, newStatus)
      onNotice(`Box ${boxNumero} ahora se encuentra: ${newStatus}`)
    } catch (err) {
      console.error('Error al cambiar estado de box:', err)
      onNotice(err.message || 'Error al actualizar el estado del box.')
    } finally {
      setIsUpdatingBox(null)
    }
  }

  const getPillModifier = (estadoValue) => {
    const normalized = normalizeStatus(estadoValue)

    if (normalized === 'disponible') return 'active-boxes-card__pill--disponible'
    if (normalized === 'en atencion') return 'active-boxes-card__pill--atencion'
    if (normalized === 'en pausa') return 'active-boxes-card__pill--pausa'
    return 'active-boxes-card__pill--fuera'
  }

  const getInitials = (nombre, apellidos) => {
    const first = (nombre || '').trim().charAt(0).toUpperCase()
    const last = (apellidos || '').trim().charAt(0).toUpperCase()
    return `${first}${last}` || 'TX'
  }

  const isStaffClickable = Boolean(onSelectStaff)

  return (
    <div className="active-boxes-card">
      {/* Cabecera */}
      <div className="active-boxes-card__header">
        <div className="active-boxes-card__header-left">
          <div className="active-boxes-card__title-row">
            <Tv size={18} className="active-boxes-card__title-icon" aria-hidden="true" />
            <h3 className="active-boxes-card__title">Boxes de atención</h3>
          </div>
          <p className="active-boxes-card__subtitle">
            {canToggleStatus
              ? 'Monitoreo en línea y control operativo de boxes'
              : 'Monitoreo en línea del estado operativo de boxes'}
          </p>
        </div>

        {actionSlot && (
          <div className="active-boxes-card__header-right">
            {actionSlot}
          </div>
        )}
      </div>

      {/* Controles: Filtro desplegable */}
      <div className="active-boxes-card__toolbar">
        <div className="active-boxes-card__select-wrapper">
          <Filter size={13} className="active-boxes-card__select-icon" aria-hidden="true" />
          <select
            className="active-boxes-card__select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar boxes por estado"
          >
            <option value="all">Todos los boxes ({counts.total})</option>
            <option value="disponible">Disponibles ({counts.disponibles})</option>
            <option value="en atencion">En atención ({counts.atencion})</option>
            <option value="en pausa">En pausa ({counts.pausa})</option>
            <option value="fuera de servicio">Fuera de servicio ({counts.fuera})</option>
          </select>
          <ChevronDown size={13} className="active-boxes-card__select-arrow" aria-hidden="true" />
        </div>
      </div>

      {/* Error Banner */}
      {boxesError && (
        <div className="active-boxes-card__error-banner" role="alert">
          <span>{boxesError}</span>
          <button
            type="button"
            className="active-boxes-card__action-btn"
            onClick={() => refreshBoxes()}
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Lista de Boxes */}
      {boxesLoading && orderedBoxes.length === 0 ? (
        <div className="active-boxes-card__loading">
          <div className="active-boxes-card__spinner" />
          <span>Sincronizando boxes en tiempo real...</span>
        </div>
      ) : orderedBoxes.length === 0 ? (
        <div className="active-boxes-card__empty">
          <p>No se encontraron boxes registrados en el sistema.</p>
        </div>
      ) : filteredBoxes.length === 0 ? (
        <div className="active-boxes-card__empty">
          <p>
            No hay boxes{' '}
            {statusFilter === 'disponible'
              ? 'disponibles'
              : statusFilter === 'en atencion'
                ? 'en atención'
                : statusFilter === 'en pausa'
                  ? 'en pausa'
                  : 'fuera de servicio'}
            .{' '}
            <button
              type="button"
              className="active-boxes-card__clear-filter-btn"
              onClick={() => setStatusFilter('all')}
            >
              Ver todos ({counts.total})
            </button>
          </p>
        </div>
      ) : (
        <ul className="active-boxes-card__list">
          {filteredBoxes.map((box) => {
            const boxNumero = Number(box.numero)
            const estadoActual = box.estado || (box.activo === false ? 'Fuera de servicio' : 'Disponible')
            const estadoNorm = normalizeStatus(estadoActual)
            const isDisponible = estadoNorm === 'disponible'
            const isEnAtencion = estadoNorm === 'en atencion'
            const isEnPausa = estadoNorm === 'en pausa'
            const isFuera = estadoNorm === 'fuera de servicio'
            const isBusy = isUpdatingBox === boxNumero

            const staff = box.personal_actual
            const paciente = box.paciente_actual

            const itemModifierClass = isDisponible
              ? 'active-boxes-card__item--disponible'
              : isEnAtencion
                ? 'active-boxes-card__item--atencion'
                : isEnPausa
                  ? 'active-boxes-card__item--pausa'
                  : 'active-boxes-card__item--fuera'

            return (
              <li key={box.id ?? boxNumero} className={`active-boxes-card__item ${itemModifierClass}`}>
                {/* Cabecera del Box: Nombre + Píldora de estado */}
                <div className="active-boxes-card__box-header">
                  <div className="active-boxes-card__box-title-wrap">
                    <span className="active-boxes-card__box-name">
                      {box.nombre || `Box ${boxNumero}`}
                    </span>
                    {box.discapacidad && (
                      <span
                        className="active-boxes-card__tag-accesible"
                        title="Box adaptado con acceso prioritario para movilidad reducida"
                      >
                        <Accessibility size={11} aria-hidden="true" />
                        Accesible
                      </span>
                    )}
                  </div>

                  <span className={`active-boxes-card__pill ${getPillModifier(estadoActual)}`}>
                    {isDisponible && <CheckCircle2 size={11} aria-hidden="true" />}
                    {isEnAtencion && <Activity size={11} aria-hidden="true" />}
                    {isEnPausa && <PauseCircle size={11} aria-hidden="true" />}
                    {isFuera && <AlertTriangle size={11} aria-hidden="true" />}
                    {isEnAtencion ? 'En atención' : isEnPausa ? 'En pausa' : estadoActual}
                  </span>
                </div>

                {/* Personal asignado en el Box (Estático sin clics en Box, Clickeable en Jefa) */}
                <div className="active-boxes-card__staff-row">
                  <div
                    className={`active-boxes-card__staff-info ${isStaffClickable && staff ? 'active-boxes-card__staff-info--clickable' : ''}`}
                    onClick={isStaffClickable && staff ? () => onSelectStaff(staff) : undefined}
                    role={isStaffClickable && staff ? 'button' : undefined}
                    tabIndex={isStaffClickable && staff ? 0 : undefined}
                    onKeyDown={
                      isStaffClickable && staff
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onSelectStaff(staff)
                            }
                          }
                        : undefined
                    }
                    title={
                      isStaffClickable && staff
                        ? `Ver tickets y atenciones de ${staff.nombre_completo || staff.nombre}`
                        : undefined
                    }
                  >
                    {staff ? (
                      <>
                        <div className="active-boxes-card__staff-avatar" title={staff.rol || 'Técnico'}>
                          {getInitials(staff.nombre, staff.apellidos)}
                        </div>
                        <div className="active-boxes-card__staff-details">
                          <span className="active-boxes-card__staff-name">
                            {staff.nombre_completo || `${staff.nombre} ${staff.apellidos}`}
                          </span>
                          <span className="active-boxes-card__staff-sub">
                            {staff.rol || 'Personal'}{staff.matricula ? ` · Mat. ${staff.matricula}` : ''}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="active-boxes-card__staff-avatar active-boxes-card__staff-avatar--vacant">
                          <UserX size={13} aria-hidden="true" />
                        </div>
                        <div className="active-boxes-card__staff-details">
                          <span className="active-boxes-card__staff-vacant">
                            Sin personal en box
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Botón minimalista de acción rápida: SOLO SE RENDERIZA SI canToggleStatus=true */}
                  {canToggleStatus && (
                    <div className="active-boxes-card__actions">
                      {isFuera ? (
                        <button
                          type="button"
                          className="active-boxes-card__action-btn active-boxes-card__action-btn--toggle-disponible"
                          onClick={() => handleToggleBoxStatus(box)}
                          disabled={isBusy}
                          title="Habilitar box y dejarlo en estado Disponible"
                        >
                          <Power size={11} aria-hidden="true" />
                          <span>{isBusy ? 'Habilitando...' : 'Habilitar'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="active-boxes-card__action-btn active-boxes-card__action-btn--toggle-fuera"
                          onClick={() => handleToggleBoxStatus(box)}
                          disabled={isBusy || isEnAtencion}
                          title={
                            isEnAtencion
                              ? 'No se puede inhabilitar mientras hay una consulta asistencial en curso'
                              : 'Poner fuera de servicio por mantenimiento o receso'
                          }
                        >
                          <Power size={11} aria-hidden="true" />
                          <span>{isBusy ? 'Cerrando...' : 'Inhabilitar'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Paciente en Atención (si aplica) */}
                {isEnAtencion && paciente && (
                  <div className="active-boxes-card__patient-row">
                    <Clock size={12} className="active-boxes-card__patient-icon" aria-hidden="true" />
                    <span>
                      En atención: <strong className="active-boxes-card__patient-totem">Turno {paciente.num_totem}</strong>
                      {paciente.paciente_nombre ? ` (${paciente.paciente_nombre})` : ''}
                    </span>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
