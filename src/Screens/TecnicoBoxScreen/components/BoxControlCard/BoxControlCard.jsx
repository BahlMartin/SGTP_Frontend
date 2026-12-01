import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Tv } from 'lucide-react'
import './BoxControlCard.css'

const STATUS_OPTIONS = [
  { value: 'Disponible', label: 'Disponible', tone: 'disponible', isAutomatic: false },
  { value: 'En pausa', label: 'En pausa', tone: 'pausa', isAutomatic: false },
  { value: 'En atencion', label: 'En atención', tone: 'atencion', isAutomatic: true }
]

const STATUS_META = {
  Disponible: { label: 'Disponible', tone: 'disponible' },
  'En pausa': { label: 'En pausa', tone: 'pausa' },
  'En atencion': { label: 'En atención', tone: 'atencion' },
  'Fuera de servicio': { label: 'Fuera de servicio', tone: 'fuera' }
}

export default function BoxControlCard({
  boxesList = [],
  currentBoxNumber,
  onSelectBox,
  currentStatus,
  onStatusChange,
  disabled = false
}) {
  const [isBoxListOpen, setIsBoxListOpen] = useState(false)
  const [isStatusListOpen, setIsStatusListOpen] = useState(false)
  const selectorRef = useRef(null)
  const statusSelectorRef = useRef(null)
  const isOutOfService = currentStatus === 'Fuera de servicio'
  const isPaused = currentStatus === 'En pausa'
  const activeStatusMeta = STATUS_META[currentStatus] || STATUS_META.Disponible

  const availableBoxes = useMemo(() => {
    const boxesByNumber = new Map(
      boxesList
        .filter((box) => Number.isFinite(Number(box.numero)))
        .map((box) => [Number(box.numero), box])
    )

    if (!boxesByNumber.has(Number(currentBoxNumber))) {
      boxesByNumber.set(Number(currentBoxNumber), {
        numero: Number(currentBoxNumber),
        nombre: `Box ${currentBoxNumber}`
      })
    }

    return Array.from(boxesByNumber.values()).sort(
      (firstBox, secondBox) => Number(firstBox.numero) - Number(secondBox.numero)
    )
  }, [boxesList, currentBoxNumber])

  useEffect(() => {
    const handleClickOutside = (mouseEvent) => {
      if (selectorRef.current && !selectorRef.current.contains(mouseEvent.target)) {
        setIsBoxListOpen(false)
      }
      if (statusSelectorRef.current && !statusSelectorRef.current.contains(mouseEvent.target)) {
        setIsStatusListOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSelectorKeyDown = (keyboardEvent) => {
    if (keyboardEvent.key === 'Escape') {
      setIsBoxListOpen(false)
    } else if (keyboardEvent.key === 'ArrowDown' || keyboardEvent.key === 'Enter') {
      keyboardEvent.preventDefault()
      setIsStatusListOpen(false)
      setIsBoxListOpen(true)
    }
  }

  const handleStatusKeyDown = (keyboardEvent) => {
    if (keyboardEvent.key === 'Escape') {
      setIsStatusListOpen(false)
    } else if (keyboardEvent.key === 'ArrowDown' || keyboardEvent.key === 'Enter') {
      keyboardEvent.preventDefault()
      setIsBoxListOpen(false)
      setIsStatusListOpen(true)
    }
  }

  return (
    <div className="box-control-card">
      <div className="box-control-card__header">
        <Tv className="box-control-card__header-icon" />
        <h2 className="box-control-card__title">Panel de control de box</h2>
      </div>

      <div className="box-control-card__select-group">
        <span className="box-control-card__select-label">
          Box asignado
        </span>
        <div className="box-control-card__selector" ref={selectorRef}>
          <button
            id="box-assigned-select"
            type="button"
            className="box-control-card__select-input"
            aria-haspopup="listbox"
            aria-expanded={isBoxListOpen}
            aria-controls="box-assigned-options"
            onClick={() => {
              setIsStatusListOpen(false)
              setIsBoxListOpen((isOpen) => !isOpen)
            }}
            onKeyDown={handleSelectorKeyDown}
            disabled={disabled}
          >
            <span>Box {currentBoxNumber}</span>
            <ChevronDown
              className={`box-control-card__select-icon ${
                isBoxListOpen ? 'box-control-card__select-icon--open' : ''
              }`}
              aria-hidden="true"
            />
          </button>
          {isBoxListOpen && (
            <ul
              id="box-assigned-options"
              className="box-control-card__options"
              role="listbox"
              aria-label="Seleccionar box"
            >
              {availableBoxes.map((box) => {
                const boxNumber = Number(box.numero)
                const isSelected = boxNumber === Number(currentBoxNumber)
                const boxFuera = box.estado === 'Fuera de servicio'

                return (
                  <li key={boxNumber} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`box-control-card__option ${
                        isSelected ? 'box-control-card__option--selected' : ''
                      }`}
                      onClick={() => {
                        onSelectBox(boxNumber)
                        setIsBoxListOpen(false)
                      }}
                    >
                      <span>{box.nombre || `Box ${boxNumber}`}</span>
                      {boxFuera && (
                        <span className="box-control-card__option-tag-fuera">
                          Fuera de serv.
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="box-control-card__select-group box-control-card__select-group--last">
        <span className="box-control-card__select-label">
          Estado del box
        </span>
        <div className="box-control-card__selector" ref={statusSelectorRef}>
          <button
            id="box-status-select"
            type="button"
            className={`box-control-card__select-input box-control-card__select-input--${activeStatusMeta.tone}`}
            aria-haspopup="listbox"
            aria-expanded={isStatusListOpen}
            aria-controls="box-status-options"
            onClick={() => {
              setIsBoxListOpen(false)
              setIsStatusListOpen((isOpen) => !isOpen)
            }}
            onKeyDown={handleStatusKeyDown}
            disabled={disabled || isOutOfService}
            title={
              isOutOfService
                ? 'Solo la Jefa de Laboratorio puede habilitar un box fuera de servicio'
                : 'Cambiar estado operativo del box'
            }
          >
            <span className="box-control-card__status-value">
              <span
                className={`box-control-card__status-dot box-control-card__status-dot--${activeStatusMeta.tone}`}
                aria-hidden="true"
              />
              <span>{activeStatusMeta.label}</span>
            </span>
            <ChevronDown
              className={`box-control-card__select-icon ${
                isStatusListOpen ? 'box-control-card__select-icon--open' : ''
              }`}
              aria-hidden="true"
            />
          </button>
          {isStatusListOpen && (
            <ul
              id="box-status-options"
              className="box-control-card__options"
              role="listbox"
              aria-label="Seleccionar estado del box"
            >
              {STATUS_OPTIONS.map((option) => {
                const isSelected = currentStatus === option.value
                return (
                  <li key={option.value} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.isAutomatic}
                      title={
                        option.isAutomatic
                          ? 'Se activa automáticamente al llamar a un paciente'
                          : undefined
                      }
                      className={`box-control-card__option ${
                        isSelected ? 'box-control-card__option--selected' : ''
                      } ${option.isAutomatic ? 'box-control-card__option--disabled' : ''}`}
                      onClick={() => {
                        if (option.isAutomatic) return
                        onStatusChange(option.value)
                        setIsStatusListOpen(false)
                      }}
                    >
                      <span className="box-control-card__status-value">
                        <span
                          className={`box-control-card__status-dot box-control-card__status-dot--${option.tone}`}
                          aria-hidden="true"
                        />
                        <span>{option.label}</span>
                      </span>
                      {option.isAutomatic && (
                        <span className="box-control-card__option-tag-auto">
                          Automático
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

      {isPaused && !isOutOfService && (
        <p className="box-control-card__pause-hint" role="status">
          Box en pausa breve. Cambiá a Disponible para volver a llamar pacientes.
        </p>
      )}

      {isOutOfService && (
        <p className="box-control-card__out-of-service-hint" role="status">
          Este box está fuera de servicio. Solo la Jefa de Laboratorio puede habilitarlo.
        </p>
      )}
    </div>
  )
}
