import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  BellRing,
  Clock,
  Smartphone,
  Wifi,
  WifiOff,
  Lock,
  ShieldAlert,
  KeyRound,
  Eye,
  EyeOff,
  RefreshCw,
  LogOut
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import Logo from '../../components/Logo/Logo'
import {
  getMonitorBoxToken,
  setMonitorBoxToken,
  clearMonitorBoxToken,
  fetchMonitorBoxAccessStatusApi,
  unlockMonitorBoxApi,
  fetchMonitorBoxSnapshotApi,
  createMonitorWebSocket,
  fetchTtsBoxAudioBlob
} from '../../services/monitorService'
import {
  MonitorAudioQueue,
  buildMonitorAnnouncementText
} from '../../utils/monitorAudio'
import {
  formatRecallBadge,
  getMonitorStatusMeta,
  mergeMonitorHistory,
  normalizeMonitorCallItem,
  useMonitorClock,
  useFullscreenToggle
} from '../../utils/monitorDisplay'
import { formatTimeHHMM } from '../../utils/formatters'
import './MonitorBoxScreen.css'

const HISTORY_LIMIT = 8
const MAX_PASSCODE_ATTEMPTS = 3

function extractBoxSnapshot(snapshot) {
  const boxBlock =
    snapshot?.boxes && typeof snapshot.boxes === 'object'
      ? snapshot.boxes
      : snapshot?.box && typeof snapshot.box === 'object'
        ? snapshot.box
        : snapshot

  const rawHistory =
    boxBlock?.historial ||
    boxBlock?.ultimos ||
    snapshot?.box_historial ||
    []

  const historial = Array.isArray(rawHistory)
    ? rawHistory.map((item) => normalizeMonitorCallItem({ ...item, canal: 'box' })).filter(Boolean).slice(0, HISTORY_LIMIT)
    : []

  const rawActual =
    boxBlock?.llamado_actual ??
    boxBlock?.actual ??
    snapshot?.box_actual ??
    snapshot?.llamado_actual ??
    null

  let actual = rawActual ? normalizeMonitorCallItem({ ...rawActual, canal: 'box' }) : null
  if (!actual && historial.length > 0) {
    const activeInHistory = historial.find((item) => getMonitorStatusMeta(item.estado, 'box').isCalling)
    if (activeInHistory) actual = activeInHistory
  }

  return { actual, historial }
}

export default function MonitorBoxScreen() {
  const containerRef = useRef(null)
  const audioQueueRef = useRef(null)
  const wsCtrlRef = useRef(null)
  const hasConnectedOnceRef = useRef(false)

  // Gate states: 'checking' | 'not_configured' | 'passcode_required' | 'locked_out' | 'unlocked'
  const [gateState, setGateState] = useState('checking')
  const [accessMeta, setAccessMeta] = useState({
    intentosFallidos: 0,
    intentosRestantes: MAX_PASSCODE_ATTEMPTS,
    bloqueadoEn: null
  })
  const [passcode, setPasscode] = useState('')
  const [showPasscode, setShowPasscode] = useState(false)
  const [unlockError, setUnlockError] = useState('')
  const [isUnlocking, setIsUnlocking] = useState(false)

  // Monitor TV states
  const [monitorToken, setMonitorTokenState] = useState(() => getMonitorBoxToken())
  const [actual, setActual] = useState(null)
  const [historial, setHistorial] = useState([])
  const [wsStatus, setWsStatus] = useState('disconnected')
  const [pulseKey, setPulseKey] = useState(0)
  const [audioUnlocked, setAudioUnlocked] = useState(false)
  const [volume, setVolume] = useState(0.85)
  const [muted, setMuted] = useState(false)

  const { timeLabel, dateLabel } = useMonitorClock()
  const { isFullscreen, toggleFullscreen } = useFullscreenToggle(containerRef)

  const miTurnoUrl = typeof window !== 'undefined' ? `${window.location.origin}/mi-turno` : '/mi-turno'

  const lockMonitorLocally = useCallback((nextGate = 'passcode_required', notice = '') => {
    clearMonitorBoxToken()
    setMonitorTokenState(null)
    setActual(null)
    setHistorial([])
    audioQueueRef.current?.clear()
    if (wsCtrlRef.current) {
      wsCtrlRef.current.close()
      wsCtrlRef.current = null
    }
    setWsStatus('disconnected')
    if (notice) setUnlockError(notice)
    setGateState(nextGate)
  }, [])

  const hydrateBoxSnapshot = useCallback(async (tokenOverride = null) => {
    const activeToken = tokenOverride || getMonitorBoxToken()
    if (!activeToken) {
      lockMonitorLocally('passcode_required')
      return false
    }

    try {
      const snapshot = await fetchMonitorBoxSnapshotApi(activeToken)
      const parsed = extractBoxSnapshot(snapshot)
      setActual(parsed.actual)
      setHistorial(parsed.historial)
      return true
    } catch (err) {
      if (err?.status === 423) {
        setAccessMeta((prev) => ({
          ...prev,
          intentosFallidos: MAX_PASSCODE_ATTEMPTS,
          intentosRestantes: 0,
          bloqueadoEn: err?.data?.bloqueado_en || prev.bloqueadoEn
        }))
        lockMonitorLocally('locked_out')
        return false
      }
      if (err?.status === 401 || err?.status === 403) {
        lockMonitorLocally('passcode_required', 'La clave de acceso expiró o fue modificada por Jefatura.')
        return false
      }
      return false
    }
  }, [lockMonitorLocally])

  const checkAccessGate = useCallback(async (noticeOnPasscode = '') => {
    setGateState('checking')
    try {
      const status = await fetchMonitorBoxAccessStatusApi()
      const isBlocked = Boolean(status?.bloqueado ?? status?.monitor_box_bloqueado)
      const isConfigured = status?.clave_configurada !== false && status?.configurada !== false
      const failedCount = Number(status?.intentos_fallidos ?? status?.intentos_fallidos_box ?? 0) || 0
      const remaining = Number(status?.intentos_restantes ?? Math.max(0, MAX_PASSCODE_ATTEMPTS - failedCount))

      setAccessMeta({
        intentosFallidos: failedCount,
        intentosRestantes: remaining,
        bloqueadoEn: status?.bloqueado_en || null
      })

      if (isBlocked) {
        clearMonitorBoxToken()
        setMonitorTokenState(null)
        setActual(null)
        setHistorial([])
        setGateState('locked_out')
        return
      }

      if (!isConfigured) {
        clearMonitorBoxToken()
        setMonitorTokenState(null)
        setGateState('not_configured')
        return
      }

      const existingToken = getMonitorBoxToken()
      if (existingToken) {
        const snapshotOk = await hydrateBoxSnapshot(existingToken)
        if (snapshotOk) {
          setMonitorTokenState(existingToken)
          setUnlockError('')
          setGateState('unlocked')
          return
        }
      }

      if (noticeOnPasscode) setUnlockError(noticeOnPasscode)
      setGateState('passcode_required')
    } catch {
      const existingToken = getMonitorBoxToken()
      if (existingToken) {
        const snapshotOk = await hydrateBoxSnapshot(existingToken)
        if (snapshotOk) {
          setMonitorTokenState(existingToken)
          setGateState('unlocked')
          return
        }
      }
      setUnlockError('No se pudo verificar el estado de acceso del Monitor de Box.')
      setGateState('passcode_required')
    }
  }, [hydrateBoxSnapshot])

  useEffect(() => {
    const queue = new MonitorAudioQueue({
      canal: 'box',
      volume,
      muted,
      onUnlockChange: (unlocked) => setAudioUnlocked(unlocked)
    })
    audioQueueRef.current = queue

    return () => {
      queue.destroy()
      audioQueueRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (audioQueueRef.current) {
      audioQueueRef.current.setVolume(volume)
    }
  }, [volume])

  useEffect(() => {
    if (audioQueueRef.current) {
      audioQueueRef.current.setMuted(muted)
    }
  }, [muted])

  useEffect(() => {
    checkAccessGate()
  }, [checkAccessGate])

  useEffect(() => {
    if (gateState !== 'unlocked' || !monitorToken) {
      return undefined
    }

    hasConnectedOnceRef.current = false
    const wsCtrl = createMonitorWebSocket('box', {
      token: monitorToken,
      onStatusChange: (status) => {
        setWsStatus(status)
        if (status === 'connected' || status === 'authenticated') {
          if (hasConnectedOnceRef.current) {
            hydrateBoxSnapshot(monitorToken)
          }
          hasConnectedOnceRef.current = true
        }
      },
      onAuthError: (errPayload) => {
        const reason =
          errPayload?.data?.detail ||
          errPayload?.detail ||
          errPayload?.reason ||
          'Acceso revocado o clave modificada por Jefatura.'
        lockMonitorLocally('checking', reason)
        checkAccessGate(reason)
      },
      onMessage: (msg) => {
        const eventName = msg?.event || msg?.action || msg?.type
        if (!eventName) return

        if (eventName === 'MONITOR_CONFIG_UPDATED') {
          hydrateBoxSnapshot(monitorToken)
          return
        }

        const canal = msg?.canal || msg?.data?.canal || (msg?.box_numero != null || msg?.data?.box_numero != null ? 'box' : '')
        if (canal && canal !== 'box') return

        if (eventName === 'MONITOR_CALL') {
          const item = normalizeMonitorCallItem({ ...msg, canal: 'box' })
          if (!item) return

          setActual(item)
          setHistorial((prev) => mergeMonitorHistory(prev, item, HISTORY_LIMIT))
          setPulseKey((k) => k + 1)

          const ticketId = item.ticket_id || item.id
          const intento = item.intentos_llamado || 1
          audioQueueRef.current?.enqueue({
            canal: 'box',
            turno: item.numero_llamado,
            intento,
            ticketId,
            pacienteDisplay: item.paciente_display,
            boxNumero: item.box_numero,
            fetchAudioBlob: ticketId
              ? (signal) => fetchTtsBoxAudioBlob(ticketId, intento, { signal, token: monitorToken })
              : null,
            text: buildMonitorAnnouncementText({
              canal: 'box',
              turno: item.numero_llamado,
              intento,
              pacienteDisplay: item.paciente_display,
              boxNumero: item.box_numero
            })
          })
          return
        }

        if (eventName === 'MONITOR_STATUS_CHANGED') {
          const item = normalizeMonitorCallItem({ ...msg, canal: 'box' })
          if (item) {
            setHistorial((prev) => mergeMonitorHistory(prev, item, HISTORY_LIMIT))
            setActual((prevActual) => {
              if (!prevActual) return null
              const matches =
                (item.ticket_id && prevActual.ticket_id === item.ticket_id) ||
                prevActual.id === item.id ||
                prevActual.numero_llamado === item.numero_llamado
              if (matches && !getMonitorStatusMeta(item.estado, 'box').isCalling) {
                return null
              }
              return matches ? { ...prevActual, ...item } : prevActual
            })
          }
          hydrateBoxSnapshot(monitorToken)
        }
      }
    })

    wsCtrlRef.current = wsCtrl
    return () => {
      wsCtrl.close()
      if (wsCtrlRef.current === wsCtrl) {
        wsCtrlRef.current = null
      }
    }
  }, [gateState, monitorToken, hydrateBoxSnapshot, lockMonitorLocally, checkAccessGate])

  const handleUnlockSubmit = async (e) => {
    e.preventDefault()
    if (!passcode.trim() || isUnlocking) return

    setIsUnlocking(true)
    setUnlockError('')

    try {
      const result = await unlockMonitorBoxApi(passcode.trim())
      if (result.ok && result.data?.token) {
        const newToken = result.data.token
        setMonitorBoxToken(newToken)
        setMonitorTokenState(newToken)
        setPasscode('')
        setAccessMeta({
          intentosFallidos: 0,
          intentosRestantes: MAX_PASSCODE_ATTEMPTS,
          bloqueadoEn: null
        })
        await audioQueueRef.current?.unlock()
        await hydrateBoxSnapshot(newToken)
        setGateState('unlocked')
        return
      }

      if (result.status === 423 || result.data?.bloqueado || result.data?.monitor_box_bloqueado) {
        setPasscode('')
        setAccessMeta({
          intentosFallidos: MAX_PASSCODE_ATTEMPTS,
          intentosRestantes: 0,
          bloqueadoEn: result.data?.bloqueado_en || null
        })
        setGateState('locked_out')
        return
      }

      if (result.status === 401) {
        const failed = Number(result.data?.intentos_fallidos ?? 0)
        const remaining = Number(
          result.data?.intentos_restantes ?? Math.max(0, MAX_PASSCODE_ATTEMPTS - failed)
        )
        setAccessMeta((prev) => ({
          ...prev,
          intentosFallidos: failed || prev.intentosFallidos + 1,
          intentosRestantes: remaining
        }))
        setUnlockError(
          result.data?.detail ||
            result.data?.error ||
            `Clave incorrecta. Intentos restantes: ${remaining} de ${MAX_PASSCODE_ATTEMPTS}.`
        )
        return
      }

      if (result.status === 400) {
        setUnlockError(
          result.data?.detail ||
            result.data?.error ||
            'No hay una clave configurada o la solicitud es inválida.'
        )
        if (result.data?.clave_configurada === false) {
          setGateState('not_configured')
        }
        return
      }

      setUnlockError(result.data?.detail || 'No se pudo desbloquear el Monitor de Box.')
    } catch {
      setUnlockError('Error de conexión al verificar la clave del Monitor de Box.')
    } finally {
      setIsUnlocking(false)
    }
  }

  const handleUnlockAudio = async () => {
    if (audioQueueRef.current) {
      const ok = await audioQueueRef.current.unlock()
      if (ok) setAudioUnlocked(true)
    } else {
      setAudioUnlocked(true)
    }
  }

  // Render de Compuerta de Seguridad (checking / locked_out / not_configured / passcode_required)
  if (gateState !== 'unlocked') {
    return (
      <div ref={containerRef} className="mon-box mon-box--gate">
        <header className="mon-box__header">
          <div className="mon-box__brand">
            <Logo />
            <div className="mon-box__brand-text">
              <span className="mon-box__eyebrow">SGTP · ACCESO PROTEGIDO</span>
              <h1 className="mon-box__title">Monitor de Boxes de Atención</h1>
            </div>
          </div>

          <div className="mon-box__clock">
            <Clock size={20} />
            <div className="mon-box__clock-text">
              <span className="mon-box__clock-time">{timeLabel}</span>
              <span className="mon-box__clock-date">{dateLabel}</span>
            </div>
          </div>
        </header>

        <main className="mon-box__gate-main">
          {gateState === 'checking' && (
            <div className="mon-box__gate-card">
              <div className="mon-box__gate-icon mon-box__gate-icon--teal">
                <RefreshCw size={36} className="mon-box__spin" />
              </div>
              <h2>Verificando estado del monitor...</h2>
              <p>Conectando con el servidor de seguridad de SGTP.</p>
            </div>
          )}

          {gateState === 'locked_out' && (
            <div className="mon-box__gate-card mon-box__gate-card--locked">
              <div className="mon-box__gate-icon mon-box__gate-icon--danger">
                <ShieldAlert size={42} />
              </div>
              <h2>Monitor de Box bloqueado — Solicite restitución a Jefatura</h2>
              <p>
                Se superó el límite de {MAX_PASSCODE_ATTEMPTS} intentos fallidos. Por seguridad,
                este monitor permanecerá bloqueado hasta que Jefatura realice la restitución desde
                el panel de supervisión.
              </p>
              {accessMeta.bloqueadoEn && (
                <div className="mon-box__gate-meta">
                  Bloqueado a las {formatTimeHHMM(accessMeta.bloqueadoEn)} hs
                </div>
              )}
              <button
                type="button"
                className="mon-box__gate-btn mon-box__gate-btn--secondary"
                onClick={() => checkAccessGate()}
              >
                <RefreshCw size={18} />
                <span>Verificar si Jefatura ya restituyó el acceso</span>
              </button>
            </div>
          )}

          {gateState === 'not_configured' && (
            <div className="mon-box__gate-card">
              <div className="mon-box__gate-icon mon-box__gate-icon--warn">
                <Lock size={38} />
              </div>
              <h2>Clave de Monitor de Box no configurada</h2>
              <p>
                Para proteger los nombres de los pacientes en sala, Jefatura debe definir una
                clave de acceso en <strong>Supervisión → Seguridad y Bloqueo</strong>.
              </p>
              <button
                type="button"
                className="mon-box__gate-btn mon-box__gate-btn--secondary"
                onClick={() => checkAccessGate()}
              >
                <RefreshCw size={18} />
                <span>Reintentar verificación</span>
              </button>
            </div>
          )}

          {gateState === 'passcode_required' && (
            <form className="mon-box__gate-card" onSubmit={handleUnlockSubmit}>
              <div className="mon-box__gate-icon mon-box__gate-icon--teal">
                <KeyRound size={38} />
              </div>
              <h2>Desbloquear Monitor de Boxes</h2>
              <p>
                Este monitor muestra nombres de pacientes y número de Box asignado. Ingresá la
                clave configurada por Jefatura.
              </p>

              <div className="mon-box__pass-group">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Clave del Monitor de Box"
                  className="mon-box__pass-input"
                  autoFocus
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="mon-box__pass-toggle"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Ocultar clave' : 'Mostrar clave'}
                >
                  {showPasscode ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>

              {unlockError && (
                <div className="mon-box__gate-error" role="alert">
                  {unlockError}
                </div>
              )}

              <div className="mon-box__attempts-hint">
                Intentos disponibles: <strong>{accessMeta.intentosRestantes}</strong> de{' '}
                {MAX_PASSCODE_ATTEMPTS}
              </div>

              <button
                type="submit"
                className="mon-box__gate-btn"
                disabled={isUnlocking || !passcode.trim()}
              >
                <Lock size={18} />
                <span>{isUnlocking ? 'Verificando...' : 'Desbloquear Monitor de Box'}</span>
              </button>
            </form>
          )}
        </main>
      </div>
    )
  }

  const recallBadge = actual ? formatRecallBadge(actual.intentos_llamado) : null
  const isUrgentRecall = recallBadge?.variant === 'urgent'
  const isConnected = wsStatus === 'connected' || wsStatus === 'authenticated'

  return (
    <div ref={containerRef} className="mon-box">
      {!audioUnlocked && (
        <div
          className="mon-box__audio-overlay"
          role="button"
          tabIndex={0}
          onClick={handleUnlockAudio}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              handleUnlockAudio()
            }
          }}
        >
          <div className="mon-box__audio-modal">
            <div className="mon-box__audio-icon">
              <Volume2 size={44} />
            </div>
            <h2>Audio del Monitor de Boxes</h2>
            <p>Tocá o presioná Enter para activar el sonido</p>
            <span className="mon-box__audio-cta">Activar sonido ahora</span>
          </div>
        </div>
      )}

      <header className="mon-box__header">
        <div className="mon-box__brand">
          <Logo />
          <div className="mon-box__brand-text">
            <span className="mon-box__eyebrow">SGTP · ATENCIÓN EN BOXES</span>
            <h1 className="mon-box__title">Monitor de Boxes</h1>
          </div>
        </div>

        <div className="mon-box__header-right">
          <span className={`mon-box__conn-pill ${isConnected ? 'mon-box__conn-pill--ok' : 'mon-box__conn-pill--warn'}`}>
            {isConnected ? <Wifi size={16} /> : <WifiOff size={16} />}
            <span>{isConnected ? 'En vivo' : 'Reconectando'}</span>
          </span>
          <button
            type="button"
            className="mon-box__lock-btn"
            onClick={() => lockMonitorLocally('passcode_required')}
            title="Bloquear pantalla"
          >
            <LogOut size={16} />
            <span>Bloquear</span>
          </button>
        </div>
      </header>

      <main className="mon-box__body">
        {/* Panel Focal Principal (65%) */}
        <section className="mon-box__focal" aria-live="polite">
          {actual ? (
            <div
              key={`${actual.id}-${actual.intentos_llamado}-${pulseKey}`}
              className={`mon-box__focal-card ${pulseKey > 0 ? 'mon-box__focal-card--pulse' : ''} ${isUrgentRecall ? 'mon-box__focal-card--urgent' : ''}`}
            >
              <div className="mon-box__focal-top">
                <span className="mon-box__calling-pill">
                  <BellRing size={20} />
                  <span>LLAMANDO A BOX</span>
                </span>
                {recallBadge && (
                  <span className={`mon-box__recall-badge mon-box__recall-badge--${recallBadge.variant}`}>
                    {recallBadge.text}
                  </span>
                )}
              </div>

              <div className="mon-box__focal-center">
                <div className="mon-box__patient-name">
                  {actual.paciente_display || 'Paciente en llamado'}
                </div>

                <div className="mon-box__turn-box-row">
                  <div className="mon-box__giant-turn">{actual.numero_llamado}</div>
                  {actual.box_numero !== null && actual.box_numero !== undefined && (
                    <div className="mon-box__giant-box-badge">
                      <span className="mon-box__box-label">PASAR A</span>
                      <span className="mon-box__box-num">BOX {actual.box_numero}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="mon-box__focal-bottom">
                <span>Dirigirse al consultorio indicado</span>
                <span>Llamado a las {formatTimeHHMM(actual.ultimo_llamado_at)} hs</span>
              </div>
            </div>
          ) : (
            <div className="mon-box__focal-card mon-box__focal-card--idle">
              <div className="mon-box__idle-badge">BOXES DE ATENCIÓN</div>
              <div className="mon-box__idle-title">Aguarde su llamado</div>
              <p className="mon-box__idle-sub">
                Cuando su box esté listo, verá su nombre, turno y número de Box en esta pantalla.
              </p>
            </div>
          )}
        </section>

        {/* Columna Lateral de Historial (35%) */}
        <aside className="mon-box__history" aria-label="Últimos llamados a Box">
          <div className="mon-box__history-header">
            <h2>Últimos llamados a Box</h2>
            <span className="mon-box__history-count">Hoy · {historial.length}/8</span>
          </div>

          {historial.length === 0 ? (
            <div className="mon-box__history-empty">
              Todavía no se registraron llamados a Box hoy.
            </div>
          ) : (
            <ul className="mon-box__history-list">
              {historial.map((item) => {
                const statusMeta = getMonitorStatusMeta(item.estado, 'box')
                return (
                  <li
                    key={`${item.id}-${item.ultimo_llamado_at}`}
                    className={`mon-box__history-item mon-box__history-item--${statusMeta.key}`}
                  >
                    <div className="mon-box__history-left">
                      <span className="mon-box__history-patient">
                        {item.paciente_display || item.numero_llamado}
                      </span>
                      <div className="mon-box__history-sub">
                        <span className="mon-box__history-turn">{item.numero_llamado}</span>
                        {item.box_numero !== null && item.box_numero !== undefined && (
                          <span className="mon-box__history-box">BOX {item.box_numero}</span>
                        )}
                      </div>
                    </div>

                    <div className="mon-box__history-right">
                      <span className={`mon-box__status-badge mon-box__status-badge--${statusMeta.key}`}>
                        {statusMeta.label}
                      </span>
                      <span className="mon-box__history-time">
                        {formatTimeHHMM(item.ultimo_llamado_at)}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>
      </main>

      <footer className="mon-box__footer">
        <div className="mon-box__qr-box">
          <div className="mon-box__qr-frame">
            <QRCodeSVG
              value={miTurnoUrl}
              size={64}
              bgColor="#ffffff"
              fgColor="#051d1c"
              level="M"
            />
          </div>
          <div className="mon-box__qr-copy">
            <div className="mon-box__qr-heading">
              <Smartphone size={18} />
              <span>Escaneá para seguir tu turno en el celular</span>
            </div>
            <span className="mon-box__qr-url">{miTurnoUrl}</span>
          </div>
        </div>

        <div className="mon-box__footer-right">
          <div className="mon-box__controls" aria-label="Controles de pantalla y sonido">
            <button
              type="button"
              className="mon-box__ctrl-btn"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Activar sonido' : 'Silenciar'}
              aria-label={muted ? 'Activar sonido' : 'Silenciar'}
            >
              {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={muted ? 0 : volume}
              onChange={(e) => {
                const val = Number(e.target.value)
                setVolume(val)
                if (val > 0 && muted) setMuted(false)
              }}
              className="mon-box__vol-slider"
              aria-label="Volumen"
            />
            <button
              type="button"
              className="mon-box__ctrl-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            >
              {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          </div>

          <div className="mon-box__clock">
            <Clock size={20} />
            <div className="mon-box__clock-text">
              <span className="mon-box__clock-time">{timeLabel}</span>
              <span className="mon-box__clock-date">{dateLabel}</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
