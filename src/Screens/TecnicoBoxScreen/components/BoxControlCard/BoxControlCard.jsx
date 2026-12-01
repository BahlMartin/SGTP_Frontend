import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Tv } from 'lucide-react'
import './BoxControlCard.css'

export default function BoxControlCard({
  boxesList = [],
  currentBoxNumber,
  onSelectBox,
  currentStatus,
  onStatusChange,
  disabled = false
}) {
  const [isBoxListOpen, setIsBoxListOpen] = useState(false)
  const selectorRef = useRef(null)
  const isOutOfService = currentStatus === 'Fuera de servicio'
  const isPaused = currentStatus === 'En pausa'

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
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSelectorKeyDown = (keyboardEvent) => {
    if (keyboardEvent.key === 'Escape') {
      setIsBoxListOpen(false)
    } else if (keyboardEvent.key === 'ArrowDown' || keyboardEvent.key === 'Enter') {
      keyboardEvent.preventDefault()
      setIsBoxListOpen(true)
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
            onClick={() => setIsBoxListOpen((isOpen) => !isOpen)}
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

      <div className="box-control-card__status-buttons">
        <button
          type="button"
          className={`box-control-card__status-btn box-control-card__status-btn--disponible ${
            currentStatus === 'Disponible' ? 'box-control-card__status-btn--disponible-active' : ''
          }`}
          onClick={() => onStatusChange('Disponible')}
          disabled={disabled || isOutOfService}
          title={
            isOutOfService
              ? 'Solo la Jefa de Laboratorio puede habilitar un box fuera de servicio'
              : undefined
          }
        >
          Disponible
        </button>
        <button
          type="button"
          className={`box-control-card__status-btn box-control-card__status-btn--atencion ${
            currentStatus === 'En atencion' ? 'box-control-card__status-btn--atencion-active' : ''
          }`}
          onClick={() => onStatusChange('En atencion')}
          disabled={disabled || isOutOfService}
          title={
            isOutOfService
              ? 'No se puede pasar a atención mientras el box está fuera de servicio'
              : undefined
          }
        >
          En atención
        </button>
        <button
          type="button"
          className={`box-control-card__status-btn box-control-card__status-btn--pausa ${
            currentStatus === 'En pausa' ? 'box-control-card__status-btn--pausa-active' : ''
          }`}
          onClick={() => onStatusChange('En pausa')}
          disabled={disabled || isOutOfService}
          title={
            isOutOfService
              ? 'Solo la Jefa de Laboratorio puede habilitar un box fuera de servicio'
              : 'Poner el box en pausa breve'
          }
        >
          En pausa
        </button>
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
