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
  WifiOff
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import Logo from '../../components/Logo/Logo'
import {
  fetchPublicMonitorSnapshotApi,
  createMonitorWebSocket,
  getTtsAdmisionUrl
} from '../../services/monitorService'
import {
  MonitorAudioQueue,
  buildMonitorAnnouncementText
} from '../../utils/monitorAudio'
import {
  formatRecallBadge,
  getMonitorStatusMeta,
  getTurnCategoryLabel,
  mergeMonitorHistory,
  normalizeMonitorCallItem,
  useMonitorClock,
  useFullscreenToggle
} from '../../utils/monitorDisplay'
import { formatTimeHHMM } from '../../utils/formatters'
import './MonitorAdmisionScreen.css'

const HISTORY_LIMIT = 8

function extractAdmisionSnapshot(snapshot) {
  const admisionBlock = snapshot?.admision && typeof snapshot.admision === 'object'
    ? snapshot.admision
    : snapshot

  const rawHistory =
    admisionBlock?.historial ||
    admisionBlock?.ultimos ||
    snapshot?.admision_historial ||
    []

  const historial = Array.isArray(rawHistory)
    ? rawHistory.map(normalizeMonitorCallItem).filter(Boolean).slice(0, HISTORY_LIMIT)
    : []

  const rawActual =
    admisionBlock?.llamado_actual ??
    admisionBlock?.actual ??
    snapshot?.admision_actual ??
    null

  let actual = rawActual ? normalizeMonitorCallItem(rawActual) : null
  if (!actual && historial.length > 0) {
    const activeInHistory = historial.find((item) => getMonitorStatusMeta(item.estado, 'admision').isCalling)
    if (activeInHistory) actual = activeInHistory
  }

  return { actual, historial }
}

export default function MonitorAdmisionScreen() {
  const containerRef = useRef(null)
  const audioQueueRef = useRef(null)
  const hasConnectedOnceRef = useRef(false)

  const [actual, setActual] = useState(null)
  const [historial, setHistorial] = useState([])
  const [wsStatus, setWsStatus] = useState('connecting')
  const [pulseKey, setPulseKey] = useState(0)
  const [audioUnlocked, setAudioUnlocked] = useState(false)
  const [volume, setVolume] = useState(0.85)
  const [muted, setMuted] = useState(false)
  const [loading, setLoading] = useState(true)

  const { timeLabel, dateLabel } = useMonitorClock()
  const { isFullscreen, toggleFullscreen } = useFullscreenToggle(containerRef)

  const miTurnoUrl = typeof window !== 'undefined' ? `${window.location.origin}/mi-turno` : '/mi-turno'

  const hydrateSnapshot = useCallback(async () => {
    try {
      const snapshot = await fetchPublicMonitorSnapshotApi()
      const parsed = extractAdmisionSnapshot(snapshot)
      setActual(parsed.actual)
      setHistorial(parsed.historial)
    } catch {
      // Keep last known state on transient network error
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const queue = new MonitorAudioQueue({
      canal: 'admision',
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
    hydrateSnapshot()
  }, [hydrateSnapshot])

  useEffect(() => {
    const wsCtrl = createMonitorWebSocket('publico', {
      onStatusChange: (status) => {
        setWsStatus(status)
        if (status === 'connected' || status === 'authenticated') {
          if (hasConnectedOnceRef.current) {
            hydrateSnapshot()
          }
          hasConnectedOnceRef.current = true
        }
      },
      onMessage: (msg) => {
        const eventName = msg?.event || msg?.action || msg?.type
        if (!eventName) return

        if (eventName === 'MONITOR_CONFIG_UPDATED') {
          hydrateSnapshot()
          return
        }

        const canal = msg?.canal || msg?.data?.canal || (msg?.box_numero != null || msg?.data?.box_numero != null ? 'box' : 'admision')
        if (canal !== 'admision') return

        if (eventName === 'MONITOR_CALL') {
          const item = normalizeMonitorCallItem({ ...msg, canal: 'admision' })
          if (!item) return

          setActual(item)
          setHistorial((prev) => mergeMonitorHistory(prev, item, HISTORY_LIMIT))
          setPulseKey((k) => k + 1)

          const intento = item.intentos_llamado || 1
          audioQueueRef.current?.enqueue({
            canal: 'admision',
            turno: item.numero_llamado,
            intento,
            audioUrl: getTtsAdmisionUrl(item.numero_llamado, intento),
            text: buildMonitorAnnouncementText({
              canal: 'admision',
              turno: item.numero_llamado,
              intento
            })
          })
          return
        }

        if (eventName === 'MONITOR_STATUS_CHANGED') {
          const item = normalizeMonitorCallItem({ ...msg, canal: 'admision' })
          if (item) {
            setHistorial((prev) => mergeMonitorHistory(prev, item, HISTORY_LIMIT))
            setActual((prevActual) => {
              if (!prevActual) return null
              const matches = prevActual.id === item.id || prevActual.numero_llamado === item.numero_llamado
              if (matches && !getMonitorStatusMeta(item.estado, 'admision').isCalling) {
                return null
              }
              return matches ? { ...prevActual, ...item } : prevActual
            })
          }
          hydrateSnapshot()
        }
      }
    })

    return () => {
      wsCtrl.close()
    }
  }, [hydrateSnapshot])

  const handleUnlockAudio = async () => {
    if (audioQueueRef.current) {
      const ok = await audioQueueRef.current.unlock()
      if (ok) setAudioUnlocked(true)
    } else {
      setAudioUnlocked(true)
    }
  }

  const recallBadge = actual ? formatRecallBadge(actual.intentos_llamado) : null
  const isUrgentRecall = recallBadge?.variant === 'urgent'
  const actualCategory = actual ? getTurnCategoryLabel(actual.numero_llamado, actual.categoria_label) : ''
  const isConnected = wsStatus === 'connected' || wsStatus === 'authenticated'

  return (
    <div ref={containerRef} className="mon-adm">
      {!audioUnlocked && (
        <div
          className="mon-adm__audio-overlay"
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
          <div className="mon-adm__audio-modal">
            <div className="mon-adm__audio-icon">
              <Volume2 size={44} />
            </div>
            <h2>Audio del Monitor de Admisión</h2>
            <p>Tocá o presioná Enter para activar el sonido</p>
            <span className="mon-adm__audio-cta">Activar sonido ahora</span>
          </div>
        </div>
      )}

      <header className="mon-adm__header">
        <div className="mon-adm__brand">
          <Logo />
          <div className="mon-adm__brand-text">
            <span className="mon-adm__eyebrow">SGTP · SALA DE ESPERA</span>
            <h1 className="mon-adm__title">Monitor de Admisión</h1>
          </div>
        </div>

        <div className="mon-adm__header-right">
          <span className={`mon-adm__conn-pill ${isConnected ? 'mon-adm__conn-pill--ok' : 'mon-adm__conn-pill--warn'}`}>
            {isConnected ? <Wifi size={16} /> : <WifiOff size={16} />}
            <span>{isConnected ? 'En vivo' : 'Reconectando'}</span>
          </span>
        </div>
      </header>

      <main className="mon-adm__body">
        {/* Panel Focal Principal (65%) */}
        <section className="mon-adm__focal" aria-live="polite">
          {actual ? (
            <div
              key={`${actual.id}-${actual.intentos_llamado}-${pulseKey}`}
              className={`mon-adm__focal-card ${pulseKey > 0 ? 'mon-adm__focal-card--pulse' : ''} ${isUrgentRecall ? 'mon-adm__focal-card--urgent' : ''}`}
            >
              <div className="mon-adm__focal-top">
                <span className="mon-adm__calling-pill">
                  <BellRing size={20} />
                  <span>LLAMANDO AHORA</span>
                </span>
                {recallBadge && (
                  <span className={`mon-adm__recall-badge mon-adm__recall-badge--${recallBadge.variant}`}>
                    {recallBadge.text}
                  </span>
                )}
              </div>

              <div className="mon-adm__focal-center">
                {actualCategory && (
                  <span className="mon-adm__category-chip">{actualCategory}</span>
                )}
                <div className="mon-adm__giant-turn">{actual.numero_llamado}</div>
                <p className="mon-adm__destination">Acercarse a Admisión</p>
              </div>

              <div className="mon-adm__focal-bottom">
                <span>Mostrador de Recepción</span>
                <span>Llamado a las {formatTimeHHMM(actual.ultimo_llamado_at)} hs</span>
              </div>
            </div>
          ) : (
            <div className="mon-adm__focal-card mon-adm__focal-card--idle">
              <div className="mon-adm__idle-badge">ADMISIÓN · RECEPCIÓN</div>
              <div className="mon-adm__idle-title">
                {loading ? 'Conectando con sala de espera...' : 'Aguarde su llamado'}
              </div>
              <p className="mon-adm__idle-sub">
                Su número de turno aparecerá en esta pantalla y será anunciado por altavoz.
              </p>
            </div>
          )}
        </section>

        {/* Columna Lateral de Historial (35%) */}
        <aside className="mon-adm__history" aria-label="Últimos llamados de hoy">
          <div className="mon-adm__history-header">
            <h2>Últimos llamados</h2>
            <span className="mon-adm__history-count">Hoy · {historial.length}/8</span>
          </div>

          {historial.length === 0 ? (
            <div className="mon-adm__history-empty">
              Todavía no se registraron llamados en Admisión hoy.
            </div>
          ) : (
            <ul className="mon-adm__history-list">
              {historial.map((item) => {
                const statusMeta = getMonitorStatusMeta(item.estado, 'admision')
                const category = getTurnCategoryLabel(item.numero_llamado, item.categoria_label)
                return (
                  <li
                    key={`${item.id}-${item.ultimo_llamado_at}`}
                    className={`mon-adm__history-item mon-adm__history-item--${statusMeta.key}`}
                  >
                    <div className="mon-adm__history-left">
                      <span className="mon-adm__history-turn">{item.numero_llamado}</span>
                      <span className="mon-adm__history-cat">{category || 'Recepción'}</span>
                    </div>

                    <div className="mon-adm__history-right">
                      <span className={`mon-adm__status-badge mon-adm__status-badge--${statusMeta.key}`}>
                        {statusMeta.label}
                      </span>
                      <span className="mon-adm__history-time">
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

      <footer className="mon-adm__footer">
        <div className="mon-adm__qr-box">
          <div className="mon-adm__qr-frame">
            <QRCodeSVG
              value={miTurnoUrl}
              size={64}
              bgColor="#ffffff"
              fgColor="#0b192c"
              level="M"
            />
          </div>
          <div className="mon-adm__qr-copy">
            <div className="mon-adm__qr-heading">
              <Smartphone size={18} />
              <span>Escaneá para seguir tu turno en el celular</span>
            </div>
            <span className="mon-adm__qr-url">{miTurnoUrl}</span>
          </div>
        </div>

        <div className="mon-adm__footer-right">
          <div className="mon-adm__controls" aria-label="Controles de pantalla y sonido">
            <button
              type="button"
              className="mon-adm__ctrl-btn"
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
              className="mon-adm__vol-slider"
              aria-label="Volumen"
            />
            <button
              type="button"
              className="mon-adm__ctrl-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            >
              {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          </div>

          <div className="mon-adm__clock">
            <Clock size={20} />
            <div className="mon-adm__clock-text">
              <span className="mon-adm__clock-time">{timeLabel}</span>
              <span className="mon-adm__clock-date">{dateLabel}</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
