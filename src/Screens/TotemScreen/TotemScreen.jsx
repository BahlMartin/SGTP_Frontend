import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  Activity,
  CreditCard,
  AlertCircle,
  Stethoscope,
  FileText,
  Delete,
  CheckCircle2,
  Clock,
  RotateCcw,
  Volume2,
  Lock,
  ShieldAlert,
  KeyRound,
  Eye,
  EyeOff,
  RefreshCw
} from 'lucide-react'
import receptionService, {
  getTotemToken,
  setTotemToken,
  clearTotemToken
} from '../../services/receptionService'
import Logo from '../../components/Logo/Logo'
import { printThermalTicket } from '../../utils/ticketPrint.utils'
import { formatDateDDMMAAAA, formatTimeHHMM } from '../../utils/formatters'
import '../../components/TicketModal/TicketModal.css'
import '../../components/TicketModal/components/TicketReceipt.css'
import './TotemScreen.css'

const CATEGORIAS = [
  {
    prefijo: 'Ext',
    titulo: 'Extracción',
    descripcion: 'Análisis clínicos y laboratorio de sangre/orina',
    icono: Activity,
    colorClass: 'totem-card--extraccion'
  },
  {
    prefijo: 'G',
    titulo: 'Guardia / Urgencia',
    descripcion: 'Urgencias médicas y derivaciones inmediatas',
    icono: AlertCircle,
    colorClass: 'totem-card--guardia'
  },
  {
    prefijo: 'Med',
    titulo: 'Médicos y Personal',
    descripcion: 'Atención a profesionales de la salud y personal',
    icono: Stethoscope,
    colorClass: 'totem-card--medicos'
  },
  {
    prefijo: 'Csl',
    titulo: 'Consulta / Otros',
    descripcion: 'Consultas de mostrador y trámites administrativos',
    icono: FileText,
    colorClass: 'totem-card--consulta'
  }
]

const COUNTDOWN_INITIAL = 7

export default function TotemScreen() {
  // Compuerta de autorización del dispositivo Tótem:
  // 'checking' | 'not_configured' | 'passcode_required' | 'locked_out' | 'unlocked'
  const [gateState, setGateState] = useState('checking')
  const [totemToken, setTotemTokenState] = useState(() => getTotemToken())
  const [passcode, setPasscode] = useState('')
  const [showPasscode, setShowPasscode] = useState(false)
  const [unlockError, setUnlockError] = useState('')
  const [isUnlocking, setIsUnlocking] = useState(false)
  const [accessMeta, setAccessMeta] = useState({
    bloqueadoEn: null,
    maxIntentos: 5
  })

  const [dni, setDni] = useState('')
  const [paso, setPaso] = useState('dni') // 'dni', 'categoria', 'ticket'
  const [categoriaSeleccionada, setCategoriaSeleccionada] = useState(null)
  const [ticketEmitido, setTicketEmitido] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [countdown, setCountdown] = useState(COUNTDOWN_INITIAL)
  const [horaActual, setHoraActual] = useState(new Date())

  const countdownIntervalRef = useRef(null)
  const lastPrintedTicketKeyRef = useRef(null)

  const checkAccessGate = useCallback(async (noticeOnPasscode = '') => {
    setGateState('checking')
    const existingToken = getTotemToken()

    try {
      const status = await receptionService.getTotemAccessStatus(existingToken)
      const isBlocked = Boolean(status?.bloqueado)
      const isConfigured = status?.clave_configurada !== false
      const maxIntentos = Number(status?.max_intentos || 5) || 5

      setAccessMeta({
        bloqueadoEn: status?.bloqueado_en || null,
        maxIntentos
      })

      if (isBlocked) {
        setGateState('locked_out')
        return
      }

      if (!isConfigured) {
        clearTotemToken()
        setTotemTokenState(null)
        setGateState('not_configured')
        return
      }

      if (existingToken && status?.token_valido) {
        setTotemTokenState(existingToken)
        setUnlockError('')
        setGateState('unlocked')
        return
      }

      if (existingToken) {
        clearTotemToken()
        setTotemTokenState(null)
        setUnlockError(
          noticeOnPasscode ||
            'La autorización del Tótem expiró o la clave fue rotada por Jefatura.'
        )
      } else if (noticeOnPasscode) {
        setUnlockError(noticeOnPasscode)
      }

      setGateState('passcode_required')
    } catch {
      if (existingToken) {
        setTotemTokenState(existingToken)
        setGateState('unlocked')
        return
      }
      setUnlockError('No se pudo verificar el estado de autorización del Tótem.')
      setGateState('passcode_required')
    }
  }, [])

  useEffect(() => {
    checkAccessGate()
  }, [checkAccessGate])

  // Reloj de cabecera
  useEffect(() => {
    const clockTimer = setInterval(() => setHoraActual(new Date()), 1000)
    return () => clearInterval(clockTimer)
  }, [])

  const handleReset = useCallback(() => {
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current)
    }
    lastPrintedTicketKeyRef.current = null
    setDni('')
    setPaso('dni')
    setCategoriaSeleccionada(null)
    setTicketEmitido(null)
    setErrorMessage('')
    setIsSubmitting(false)
  }, [])

  // Captura de teclado físico (solo cuando el Tótem está desbloqueado y fuera de pantalla ticket)
  useEffect(() => {
    if (gateState !== 'unlocked' || paso === 'ticket') return

    const handleKeyDown = (event) => {
      if (/^[0-9]$/.test(event.key)) {
        if (dni.length < 9) {
          setDni((prev) => prev + event.key)
        }
      } else if (event.key === 'Backspace') {
        setDni((prev) => prev.slice(0, -1))
      } else if (event.key === 'Enter' && dni.length >= 7) {
        setPaso('categoria')
      } else if (event.key === 'Escape') {
        handleReset()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [gateState, dni, paso, handleReset])

  // Temporizador de reseteo automático en pantalla de confirmación
  useEffect(() => {
    if (paso === 'ticket') {
      setCountdown(COUNTDOWN_INITIAL)
      countdownIntervalRef.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(countdownIntervalRef.current)
            handleReset()
            return 0
          }
          return prev - 1
        })
      }, 1000)
    }

    return () => {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current)
      }
    }
  }, [paso, handleReset])

  // Impresión térmica automática al emitir el turno (en paralelo con el contador)
  useEffect(() => {
    if (paso !== 'ticket' || !ticketEmitido) return

    const ticketKey = ticketEmitido.id || `${ticketEmitido.numero_llamado}-${ticketEmitido.created_at}`
    if (lastPrintedTicketKeyRef.current === ticketKey) return

    let raf2 = null
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (lastPrintedTicketKeyRef.current === ticketKey) return
        lastPrintedTicketKeyRef.current = ticketKey
        try {
          printThermalTicket('printable-ticket')
        } catch (err) {
          console.warn('Aviso en impresión térmica del tótem, usando fallback:', err)
          window.print()
        }
      })
    })

    return () => {
      window.cancelAnimationFrame(raf1)
      if (raf2) window.cancelAnimationFrame(raf2)
    }
  }, [paso, ticketEmitido])

  const handleKeyPress = (num) => {
    if (dni.length < 9) {
      setDni((prev) => prev + num)
      setErrorMessage('')
    }
  }

  const handleDelete = () => {
    setDni((prev) => prev.slice(0, -1))
  }

  const handleClear = () => {
    setDni('')
    setErrorMessage('')
  }

  const handleContinuarACategorias = () => {
    if (dni.length < 7) {
      setErrorMessage('Por favor ingrese un número de DNI válido (mínimo 7 dígitos).')
      return
    }
    setErrorMessage('')
    setPaso('categoria')
  }

  const handleUnlockSubmit = async (e) => {
    e.preventDefault()
    if (!passcode.trim() || isUnlocking) return

    setIsUnlocking(true)
    setUnlockError('')

    try {
      const result = await receptionService.unlockTotem(passcode.trim())
      if (result.ok && result.data?.token) {
        const newToken = result.data.token
        setTotemToken(newToken)
        setTotemTokenState(newToken)
        setPasscode('')
        setUnlockError('')
        setGateState('unlocked')
        return
      }

      if (result.status === 423 || result.data?.bloqueado) {
        setPasscode('')
        setAccessMeta((prev) => ({
          ...prev,
          bloqueadoEn: result.data?.bloqueado_en || prev.bloqueadoEn
        }))
        setGateState('locked_out')
        return
      }

      if (result.status === 401) {
        setUnlockError(
          result.data?.detail ||
            result.data?.error ||
            'Clave incorrecta. Verifique la clave configurada por Jefatura.'
        )
        return
      }

      if (result.status === 400) {
        setUnlockError(
          result.data?.detail ||
            result.data?.error ||
            'No hay una clave configurada para el Tótem o la solicitud es inválida.'
        )
        if (result.data?.clave_configurada === false) {
          setGateState('not_configured')
        }
        return
      }

      setUnlockError(result.data?.detail || 'No se pudo desbloquear el Tótem.')
    } catch {
      setUnlockError('Error de conexión al verificar la clave del Tótem.')
    } finally {
      setIsUnlocking(false)
    }
  }

  const handleSeleccionarCategoria = async (cat) => {
    setCategoriaSeleccionada(cat)
    setIsSubmitting(true)
    setErrorMessage('')

    try {
      const response = await receptionService.emitirTurnoTotem({
        dni,
        prefijo: cat.prefijo,
        token: totemToken
      })
      setDni('')
      setTicketEmitido(response)
      setPaso('ticket')
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) {
        clearTotemToken()
        setTotemTokenState(null)
        handleReset()
        setUnlockError(
          error?.message ||
            'La autorización del Tótem expiró o la clave fue rotada por Jefatura. Ingrese la clave vigente.'
        )
        setGateState('passcode_required')
        return
      }
      if (error?.status === 423) {
        setGateState('locked_out')
        return
      }
      setErrorMessage(
        error.message || 'No se pudo emitir el turno en este momento. Por favor acérquese a mostrador.'
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const formatearDniVisual = (valor) => {
    if (!valor) return ''
    return valor.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  }

  const numeroLlamado = ticketEmitido?.numero_llamado?.toUpperCase()

  if (gateState !== 'unlocked') {
    return (
      <div className="totem-container totem-container--gate">
        <header className="totem-header">
          <div className="totem-header__brand">
            <Logo size="medium" />
            <div className="totem-header__titles">
              <h1 className="totem-header__title">Tótem de Autoservicio</h1>
              <p className="totem-header__subtitle">Autorización de Dispositivo &middot; SGTP</p>
            </div>
          </div>

          <div className="totem-header__clock">
            <Clock size={20} className="totem-header__clock-icon" />
            <span>
              {horaActual.toLocaleTimeString('es-AR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })}
            </span>
          </div>
        </header>

        <main className="totem-main">
          {gateState === 'checking' && (
            <div className="totem-gate-card">
              <div className="totem-gate-icon totem-gate-icon--primary">
                <RefreshCw size={36} className="totem-gate-spin" />
              </div>
              <h2>Verificando estado del Tótem...</h2>
              <p>Conectando con el servidor de seguridad de SGTP.</p>
            </div>
          )}

          {gateState === 'locked_out' && (
            <div className="totem-gate-card totem-gate-card--locked">
              <div className="totem-gate-icon totem-gate-icon--danger">
                <ShieldAlert size={40} />
              </div>
              <h2>Desbloqueo temporalmente bloqueado para esta IP</h2>
              <p>
                Se alcanzó el límite de {accessMeta.maxIntentos} intentos fallidos desde esta terminal.
                Aguarde 15 minutos antes de volver a intentar.
              </p>
              <button
                type="button"
                className="totem-gate-btn totem-gate-btn--secondary"
                onClick={() => checkAccessGate()}
              >
                <RefreshCw size={18} />
                <span>Reintentar verificación</span>
              </button>
            </div>
          )}

          {gateState === 'not_configured' && (
            <div className="totem-gate-card">
              <div className="totem-gate-icon totem-gate-icon--warn">
                <Lock size={38} />
              </div>
              <h2>Clave del Tótem no configurada</h2>
              <p>
                Para habilitar el Tótem de autoservicio, Jefatura debe definir una clave de acceso
                (mínimo 8 caracteres) en <strong>Supervisión &rarr; Seguridad y Bloqueo</strong>.
              </p>
              <button
                type="button"
                className="totem-gate-btn totem-gate-btn--secondary"
                onClick={() => checkAccessGate()}
              >
                <RefreshCw size={18} />
                <span>Reintentar verificación</span>
              </button>
            </div>
          )}

          {gateState === 'passcode_required' && (
            <form className="totem-gate-card" onSubmit={handleUnlockSubmit}>
              <div className="totem-gate-icon totem-gate-icon--primary">
                <KeyRound size={38} />
              </div>
              <h2>Habilitar Tótem de Autoservicio</h2>
              <p>
                Ingrese la clave de dispositivo configurada por Jefatura para habilitar la emisión de
                turnos en esta terminal.
              </p>

              <div className="totem-gate-pass-group">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => {
                    setUnlockError('')
                    setPasscode(e.target.value)
                  }}
                  placeholder="Clave del Tótem (mín. 8 caracteres)"
                  className="totem-gate-pass-input"
                  autoFocus
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="totem-gate-pass-toggle"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Ocultar clave' : 'Mostrar clave'}
                >
                  {showPasscode ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>

              {unlockError && (
                <div className="totem-error-banner" role="alert">
                  {unlockError}
                </div>
              )}

              <button
                type="submit"
                className="totem-gate-btn"
                disabled={isUnlocking || !passcode.trim()}
              >
                <Lock size={18} />
                <span>{isUnlocking ? 'Verificando...' : 'Habilitar Tótem'}</span>
              </button>
            </form>
          )}
        </main>

        <footer className="totem-footer">
          <span>Sistema de Gestión de Triage y Flujo de Pacientes &middot; Hospital SGTP</span>
        </footer>
      </div>
    )
  }

  return (
    <div className="totem-container">
      {/* Cabecera del Tótem */}
      <header className="totem-header">
        <div className="totem-header__brand">
          <Logo size="medium" />
          <div className="totem-header__titles">
            <h1 className="totem-header__title">Tótem de Autoservicio</h1>
            <p className="totem-header__subtitle">Llegada de Pacientes &middot; Turno de Recepción</p>
          </div>
        </div>

        <div className="totem-header__clock">
          <Clock size={20} className="totem-header__clock-icon" />
          <span>
            {horaActual.toLocaleTimeString('es-AR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            })}
          </span>
        </div>
      </header>

      {/* Contenido Principal */}
      <main className="totem-main">
        {/* PASO 1: Ingreso de DNI */}
        {paso === 'dni' && (
          <div className="totem-step totem-step--dni">
            <div className="totem-step__instructions">
              <h2 className="totem-step__title">Bienvenido/a al Laboratorio</h2>
              <p className="totem-step__description">
                Por favor, ingrese su <strong>DNI</strong> en el teclado para registrar su llegada
              </p>
            </div>

            {/* Display del DNI */}
            <div className="totem-dni-display">
              <CreditCard size={32} className="totem-dni-display__icon" />
              <div className="totem-dni-display__number">
                {dni ? (
                  formatearDniVisual(dni)
                ) : (
                  <span className="totem-dni-display__placeholder">Ingrese su DNI...</span>
                )}
              </div>
              {dni && (
                <button
                  type="button"
                  className="totem-dni-display__clear-btn"
                  onClick={handleClear}
                  title="Borrar DNI"
                >
                  <RotateCcw size={20} />
                </button>
              )}
            </div>

            {errorMessage && <div className="totem-error-banner">{errorMessage}</div>}

            {/* Teclado numérico táctil */}
            <div className="totem-keypad">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                <button
                  key={num}
                  type="button"
                  className="totem-keypad__btn"
                  onClick={() => handleKeyPress(String(num))}
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                className="totem-keypad__btn totem-keypad__btn--action totem-keypad__btn--clear"
                onClick={handleClear}
                disabled={!dni}
              >
                Borrar
              </button>
              <button
                type="button"
                className="totem-keypad__btn"
                onClick={() => handleKeyPress('0')}
              >
                0
              </button>
              <button
                type="button"
                className="totem-keypad__btn totem-keypad__btn--action totem-keypad__btn--delete"
                onClick={handleDelete}
                disabled={!dni}
                title="Retroceso"
              >
                <Delete size={28} />
              </button>
            </div>

            {/* Botón de confirmación de DNI */}
            <div className="totem-step__actions">
              <button
                type="button"
                className="totem-btn-continue"
                onClick={handleContinuarACategorias}
                disabled={dni.length < 7}
              >
                Continuar a Selección de Motivo &rarr;
              </button>
            </div>
          </div>
        )}

        {/* PASO 2: Selección de Categoría (Las 4 opciones) */}
        {paso === 'categoria' && (
          <div className="totem-step totem-step--categories">
            <div className="totem-step__instructions">
              <div className="totem-patient-chip">
                DNI: <strong>{formatearDniVisual(dni)}</strong>
                <button
                  type="button"
                  className="totem-patient-chip__change-btn"
                  onClick={() => setPaso('dni')}
                >
                  Cambiar DNI
                </button>
              </div>
              <h2 className="totem-step__title">Seleccione el motivo de su visita</h2>
              <p className="totem-step__description">
                Toque una opción para generar su número secuencial de atención:
              </p>
            </div>

            {errorMessage && <div className="totem-error-banner">{errorMessage}</div>}

            <div className="totem-categories-grid">
              {CATEGORIAS.map((cat) => {
                const IconComponent = cat.icono
                return (
                  <button
                    key={cat.prefijo}
                    type="button"
                    className={`totem-category-card ${cat.colorClass}`}
                    onClick={() => handleSeleccionarCategoria(cat)}
                    disabled={isSubmitting}
                  >
                    <div className="totem-category-card__icon-wrap">
                      <IconComponent size={44} />
                    </div>
                    <div className="totem-category-card__badge-prefix">Prefijo: {cat.prefijo}</div>
                    <h3 className="totem-category-card__title">{cat.titulo}</h3>
                    <p className="totem-category-card__desc">{cat.descripcion}</p>
                  </button>
                )
              })}
            </div>

            <div className="totem-step__actions">
              <button
                type="button"
                className="totem-btn-secondary"
                onClick={() => setPaso('dni')}
                disabled={isSubmitting}
              >
                &larr; Volver a ingresar DNI
              </button>
            </div>
          </div>
        )}

        {/* PASO 3: Ticket Emitido con éxito */}
        {paso === 'ticket' && ticketEmitido && (
          <div className="totem-step totem-step--success">
            <div className="totem-ticket-card">
              <div className="totem-ticket-card__header">
                <CheckCircle2 size={48} className="totem-ticket-card__check-icon" />
                <h2 className="totem-ticket-card__title">¡Turno asignado con éxito!</h2>
                <p className="totem-ticket-card__subtitle">
                  Tome asiento en la sala de espera
                </p>
              </div>

              <div className="totem-ticket-card__body">
                <div className="totem-ticket-card__category-badge">
                  {ticketEmitido.categoria_label || categoriaSeleccionada?.titulo || 'Atención'}
                </div>

                <div className="totem-ticket-card__number-wrap">
                  <span className="totem-ticket-card__number-label">SU NÚMERO ES</span>
                  <div className="totem-ticket-card__big-number">
                    {numeroLlamado}
                  </div>
                </div>

                <div className="totem-ticket-card__print-notice" role="status">
                  <CheckCircle2 size={22} />
                  <span>¡Su ticket se imprimió correctamente!</span>
                </div>

                <div className="totem-ticket-card__details">
                  <div className="totem-ticket-card__detail-item">
                    <span>Hora de llegada:</span>
                    <strong>
                      {new Date(ticketEmitido.created_at).toLocaleTimeString('es-AR', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </strong>
                  </div>
                </div>

                <div className="totem-ticket-card__instruction">
                  <Volume2 size={24} className="totem-ticket-card__instruction-icon" />
                  <span>
                    Aguarde a que su número <strong>{numeroLlamado}</strong> sea convocado por los parlantes y pantallas hacia el mostrador de Recepción.
                  </span>
                </div>
              </div>

              <div className="totem-ticket-card__footer">
                <div className="totem-countdown-bar">
                  Esta pantalla volverá al inicio en <strong>{countdown}</strong> segundos...
                </div>
                <button
                  type="button"
                  className="totem-btn-finish"
                  onClick={handleReset}
                >
                  Finalizar y dejar disponible
                </button>
              </div>
            </div>

            {/* Comprobante térmico 80mm oculto en pantalla (visible únicamente al imprimir) */}
            <div className="ticket-modal__receipt totem-printable-receipt" id="printable-ticket" aria-hidden="true">
              <div className="ticket-modal__receipt-header">
                <h4 className="ticket-modal__hospital-name">HOSPITAL PÚBLICO SGTP</h4>
                <p className="ticket-modal__hospital-sub">Laboratorio Central &amp; Triage</p>
              </div>

              <div className="ticket-modal__call-box">
                <span className="ticket-modal__call-label">TURNO DE RECEPCIÓN</span>
                <span className="ticket-modal__call-number">{numeroLlamado || 'S/N'}</span>
                <span className="ticket-modal__totem-id">
                  Motivo: {categoriaSeleccionada?.titulo || ticketEmitido.categoria_label || 'Atención'}
                </span>
              </div>

              <div className="ticket-modal__details">
                <div className="ticket-modal__row">
                  <span className="ticket-modal__row-label">Motivo de visita:</span>
                  <span className="ticket-modal__row-value">
                    {categoriaSeleccionada?.titulo || ticketEmitido.categoria_label || 'Atención'}
                  </span>
                </div>
                <div className="ticket-modal__row">
                  <span className="ticket-modal__row-label">Fecha y Hora:</span>
                  <span className="ticket-modal__row-value">
                    {`${formatDateDDMMAAAA(ticketEmitido.created_at)} ${formatTimeHHMM(ticketEmitido.created_at)}`}
                  </span>
                </div>
                <div className="ticket-modal__row">
                  <span className="ticket-modal__row-label">Sector destino:</span>
                  <span className="ticket-modal__row-value">Mostrador de Recepción</span>
                </div>
              </div>

              <div className="ticket-modal__receipt-footer">
                <p>
                  Por favor aguarde en la sala de espera a ser llamado por su número hacia el Mostrador de Recepción. Conserve este comprobante.
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="totem-footer">
        <span>Sistema de Gestión de Triage y Flujo de Pacientes &middot; Hospital SGTP</span>
      </footer>
    </div>
  )
}
