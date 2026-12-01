import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Info,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle
} from 'lucide-react'
import {
  createMonitorWebSocket,
  fetchMiTurnoApi,
  fetchPublicMonitorSnapshotApi,
  normalizeTurnInput,
  subscribePushApi,
  unsubscribePushApi
} from '../../services/monitorService'
import { playMonitorChime } from '../../utils/monitorAudio'
import './MiTurnoScreen.css'

const TRACKING_STORAGE_KEY = 'sgtp_mi_turno_tracking'
const FALLBACK_POLL_MS = 12000

const TURN_PREFIXES = [
  { code: 'Ext', label: 'Extracción', tone: 'extraccion' },
  { code: 'G', label: 'Guardia', tone: 'guardia' },
  { code: 'Med', label: 'Médicos', tone: 'medicos' },
  { code: 'Csl', label: 'Consulta', tone: 'consulta' }
]

const VALID_TURN_REGEX = /^(Ext|G|Med|Csl)-\d{2,}$/

function getTodayDateKey() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

function loadStoredTurn() {
  try {
    const raw = localStorage.getItem(TRACKING_STORAGE_KEY)
    if (!raw) return ''
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.fecha !== getTodayDateKey()) {
      localStorage.removeItem(TRACKING_STORAGE_KEY)
      return ''
    }
    const normalized = normalizeTurnInput(parsed.numero_llamado)
    return VALID_TURN_REGEX.test(normalized) ? normalized : ''
  } catch {
    return ''
  }
}

function saveStoredTurn(numeroLlamado) {
  try {
    if (!numeroLlamado) {
      localStorage.removeItem(TRACKING_STORAGE_KEY)
      return
    }
    localStorage.setItem(
      TRACKING_STORAGE_KEY,
      JSON.stringify({
        fecha: getTodayDateKey(),
        numero_llamado: numeroLlamado
      })
    )
  } catch {
    // Ignorar errores de almacenamiento en modo privado
  }
}

function splitTurnParts(normalizedTurn) {
  const match = String(normalizedTurn || '').match(/^(Ext|G|Med|Csl)-(\d+)$/i)
  if (!match) return { prefix: 'Ext', number: '' }
  const canonical = TURN_PREFIXES.find(
    (item) => item.code.toLowerCase() === match[1].toLowerCase()
  )
  return {
    prefix: canonical ? canonical.code : 'Ext',
    number: match[2]
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

function uint8ArraysEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function isCancelledStatus(estado) {
  const normalized = String(estado || '').trim().toLowerCase()
  return normalized === 'cancelado' || normalized === 'ausente'
}

function isCallingStatus(estado) {
  const normalized = String(estado || '').trim().toLowerCase()
  return normalized === 'en atencion' || normalized === 'en atención' || normalized === 'llamado'
}

function resolveStagePresentation(miTurnoData, trackedTurn) {
  if (!miTurnoData) {
    return {
      tone: 'waiting',
      title: 'Consultando estado...',
      description: `Buscando la situación actual del turno ${trackedTurn}.`,
      isCalling: false,
      canal: null,
      boxNumero: null,
      intentos: 0,
      notFound: false
    }
  }

  if (miTurnoData.encontrado === false || miTurnoData.found === false) {
    return {
      tone: 'finished',
      title: 'Turno no registrado hoy',
      description: `No encontramos ${trackedTurn} emitido en el día de hoy. Verificá el código en tu ticket.`,
      isCalling: false,
      canal: null,
      boxNumero: null,
      intentos: 0,
      notFound: true
    }
  }

  const rawStage = String(
    miTurnoData.etapa || miTurnoData.stage || miTurnoData.estado_etapa || miTurnoData.estado || ''
  ).toLowerCase()
  const rawCanal = String(miTurnoData.canal || miTurnoData.destino || '').toLowerCase()
  const boxNumero = miTurnoData.box_numero ?? miTurnoData.destino_box ?? null
  const intentos = Number(miTurnoData.intentos_llamado) || 0

  if (
    rawStage.includes('cancel') ||
    rawStage.includes('ausente') ||
    isCancelledStatus(miTurnoData.estado)
  ) {
    return {
      tone: 'cancelled',
      title: 'Turno cancelado / Ausente',
      description: 'Este turno fue marcado como ausente o cancelado. Acercate a Admisión si necesitás ayuda.',
      isCalling: false,
      canal: rawCanal || null,
      boxNumero,
      intentos,
      notFound: false
    }
  }

  if (rawStage.includes('finaliz') || rawStage === 'atendido' || rawStage === 'finished') {
    return {
      tone: 'finished',
      title: 'Atención finalizada',
      description: 'Tu atención en sala ya concluyó.',
      isCalling: false,
      canal: 'box',
      boxNumero,
      intentos,
      notFound: false
    }
  }

  if (
    rawStage.includes('llamado_box') ||
    rawStage.includes('llamando_box') ||
    rawStage.includes('box_llamando') ||
    (rawCanal === 'box' && isCallingStatus(miTurnoData.estado)) ||
    (boxNumero && isCallingStatus(miTurnoData.estado))
  ) {
    const boxText = boxNumero ? `Box ${boxNumero}` : 'Box asignado'
    return {
      tone: 'calling',
      title: `¡Pasá al ${boxText}!`,
      description: 'El técnico te está llamando en este momento.',
      isCalling: true,
      canal: 'box',
      boxNumero,
      intentos: intentos || 1,
      notFound: false
    }
  }

  if (
    rawStage.includes('espera_box') ||
    rawStage.includes('esperando_box') ||
    rawStage.includes('en_espera_box') ||
    (rawCanal === 'box' && String(miTurnoData.estado || '').toLowerCase() === 'pendiente')
  ) {
    return {
      tone: 'waiting',
      title: 'En espera de Box',
      description: 'Ya completaste Admisión. Aguardá en sala a que te llamen a un Box.',
      isCalling: false,
      canal: 'box',
      boxNumero: null,
      intentos,
      notFound: false
    }
  }

  if (
    rawStage.includes('llamado_admision') ||
    rawStage.includes('llamando_admision') ||
    rawStage.includes('admision_llamando') ||
    ((!rawCanal || rawCanal === 'admision') && isCallingStatus(miTurnoData.estado))
  ) {
    return {
      tone: 'calling',
      title: '¡Te están llamando a Admisión!',
      description: 'Acercate al mostrador de recepción con tu DNI.',
      isCalling: true,
      canal: 'admision',
      boxNumero: null,
      intentos: intentos || 1,
      notFound: false
    }
  }

  return {
    tone: 'waiting',
    title: 'Esperando en Admisión',
    description: 'Tu turno está en fila. Te avisaremos apenas te llamen.',
    isCalling: false,
    canal: 'admision',
    boxNumero: null,
    intentos,
    notFound: false
  }
}

function formatDestinationLabel(item, tabType) {
  if (!item) return tabType === 'admision' ? 'Admisión' : 'Box'
  if (item.box_numero !== null && item.box_numero !== undefined && item.box_numero !== '') {
    return `Box ${item.box_numero}`
  }
  if (item.destino) {
    const rawDest = String(item.destino).trim()
    const lowerDest = rawDest.toLowerCase()
    if (lowerDest === 'admision' || lowerDest === 'admisión') return 'Admisión'
    if (lowerDest === 'box') return 'Box'
    return rawDest
  }
  return tabType === 'admision' ? 'Admisión' : 'Box'
}

function formatEstadoLabel(estado) {
  const raw = String(estado || '').trim()
  if (!raw) return 'Llamado'
  const lower = raw.toLowerCase()
  if (lower === 'en atencion' || lower === 'en atención') return 'Llamando'
  if (lower === 'finalizado') return 'Atendido'
  if (lower === 'cancelado') return 'Cancelado'
  return raw
}

function normalizePublicCallItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const nested = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : {}
  const src = { ...nested, ...raw }

  const numeroLlamado =
    src.numero_llamado || src.num_llamado || src.num_totem || src.turno_numero || ''
  if (!numeroLlamado) return null

  return {
    numero_llamado: String(numeroLlamado),
    destino: src.destino || null,
    box_numero: src.box_numero ?? src.box ?? null,
    estado: src.estado || 'En Atencion',
    intentos_llamado: Number(src.intentos_llamado ?? src.intento ?? 1) || 1
  }
}

function extractAreaSnapshot(snapshot, area) {
  if (!snapshot || typeof snapshot !== 'object') {
    return { active: null, history: [] }
  }

  if (area === 'admision') {
    const section = snapshot.admision || {}
    const historyRaw =
      section.historial ||
      section.ultimos ||
      snapshot.admision_historial ||
      snapshot.historial_admision ||
      []
    const history = Array.isArray(historyRaw)
      ? historyRaw.map(normalizePublicCallItem).filter(Boolean).slice(0, 8)
      : []

    let active = normalizePublicCallItem(
      section.llamado_actual ||
        section.actual ||
        snapshot.admision_actual ||
        snapshot.llamado_actual_admision ||
        null
    )
    if (!active && history.length > 0) {
      active = history.find((item) => isCallingStatus(item.estado)) || null
    }
    return { active, history }
  }

  const section = snapshot.boxes || snapshot.box || {}
  const historyRaw =
    section.historial ||
    section.ultimos ||
    snapshot.box_historial ||
    snapshot.boxes_historial ||
    snapshot.historial_box ||
    []
  const history = Array.isArray(historyRaw)
    ? historyRaw.map(normalizePublicCallItem).filter(Boolean).slice(0, 8)
    : []

  let active = normalizePublicCallItem(
    section.llamado_actual ||
      section.actual ||
      snapshot.box_actual ||
      snapshot.llamado_actual_box ||
      null
  )
  if (!active && history.length > 0) {
    active = history.find((item) => isCallingStatus(item.estado)) || null
  }
  return { active, history }
}

export default function MiTurnoScreen() {
  const [searchParams, setSearchParams] = useSearchParams()

  const initialTurn = useMemo(() => {
    const fromQuery = normalizeTurnInput(searchParams.get('turno') || '')
    if (VALID_TURN_REGEX.test(fromQuery)) {
      return fromQuery
    }
    return loadStoredTurn()
  }, [searchParams])

  const initialParts = useMemo(() => splitTurnParts(initialTurn), [initialTurn])

  const [selectedPrefix, setSelectedPrefix] = useState(initialParts.prefix)
  const [numberInput, setNumberInput] = useState(initialParts.number)
  const [formError, setFormError] = useState('')
  const [trackedTurno, setTrackedTurno] = useState(initialTurn)

  const [miTurnoData, setMiTurnoData] = useState(null)
  const [miTurnoLoading, setMiTurnoLoading] = useState(false)
  const [miTurnoError, setMiTurnoError] = useState('')

  const [snapshot, setSnapshot] = useState(null)
  const [activeTab, setActiveTab] = useState('admision')
  const [wsStatus, setWsStatus] = useState('connecting')
  const [soundMuted, setSoundMuted] = useState(false)

  const [liveAlert, setLiveAlert] = useState(null)
  const [wakeLockActive, setWakeLockActive] = useState(false)

  const [pushLoading, setPushLoading] = useState(false)
  const [pushPermissionReady, setPushPermissionReady] = useState(false)
  const [pushSubscribedTurn, setPushSubscribedTurn] = useState('')
  const [pushEndpoint, setPushEndpoint] = useState('')
  const [pushMessage, setPushMessage] = useState('')

  const trackedTurnoRef = useRef(trackedTurno)
  const soundMutedRef = useRef(soundMuted)
  const wakeLockRef = useRef(null)
  const lastAlertKeyRef = useRef('')
  const unsubscribedFinishedTurnRef = useRef('')

  useEffect(() => {
    trackedTurnoRef.current = trackedTurno
  }, [trackedTurno])

  useEffect(() => {
    soundMutedRef.current = soundMuted
  }, [soundMuted])

  useEffect(() => {
    if (initialTurn) {
      saveStoredTurn(initialTurn)
    }
  }, [initialTurn])

  const isSecureContext = typeof window !== 'undefined' && Boolean(window.isSecureContext)

  const supportsWebPush = useMemo(() => {
    return (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    )
  }, [])

  const isIosDevice = useMemo(() => {
    if (typeof navigator === 'undefined') return false
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    )
  }, [])

  const vapidPublicKey = snapshot?.vapid_public_key || ''

  const stageInfo = useMemo(
    () => (trackedTurno ? resolveStagePresentation(miTurnoData, trackedTurno) : null),
    [miTurnoData, trackedTurno]
  )
  const stageTone = stageInfo?.tone || ''
  const stageNotFound = Boolean(stageInfo?.notFound)

  // Verifica en el montaje si ya hay permiso + suscripción Web Push activa en el navegador
  useEffect(() => {
    if (!isSecureContext || !supportsWebPush) return undefined
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return undefined
    }

    let cancelled = false

    const checkExistingSubscription = async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js')
        if (!registration || cancelled) return

        const existingSub = await registration.pushManager.getSubscription()
        if (!existingSub || cancelled) return

        setPushEndpoint(existingSub.endpoint || '')
        setPushPermissionReady(true)
      } catch {
        // Ignorar si no se puede consultar el Service Worker
      }
    }

    checkExistingSubscription()
    return () => {
      cancelled = true
    }
  }, [isSecureContext, supportsWebPush])

  // Sincroniza suscripción push existente cuando se sigue un turno activo (nunca si finalizó o se canceló)
  useEffect(() => {
    if (!trackedTurno || !isSecureContext || !supportsWebPush) return undefined
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return undefined
    }
    if (!miTurnoData || stageTone === 'finished' || stageTone === 'cancelled') {
      return undefined
    }
    if (!pushPermissionReady || pushSubscribedTurn === trackedTurno) {
      return undefined
    }

    let cancelled = false

    const syncExistingSubscription = async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js')
        if (!registration || cancelled) return

        const existingSub = await registration.pushManager.getSubscription()
        if (!existingSub || cancelled) return

        await subscribePushApi(trackedTurno, existingSub)
        if (cancelled) return
        setPushSubscribedTurn(trackedTurno)
        setPushEndpoint(existingSub.endpoint || '')
        setPushMessage(`Notificaciones en segundo plano activadas para ${trackedTurno}.`)
      } catch {
        // Si falla la sincronización silenciosa, el usuario puede reactivar manualmente
      }
    }

    syncExistingSubscription()
    return () => {
      cancelled = true
    }
  }, [
    trackedTurno,
    miTurnoData,
    stageTone,
    pushPermissionReady,
    pushSubscribedTurn,
    isSecureContext,
    supportsWebPush
  ])

  // Cuando la atención finaliza, mantiene visible la tarjeta en pantalla pero limpia localStorage y push
  useEffect(() => {
    if (!trackedTurno || stageTone !== 'finished' || stageNotFound) {
      return
    }

    saveStoredTurn('')

    if (pushEndpoint && unsubscribedFinishedTurnRef.current !== trackedTurno) {
      unsubscribedFinishedTurnRef.current = trackedTurno
      unsubscribePushApi(pushEndpoint, trackedTurno).catch(() => {})
    }
  }, [trackedTurno, stageTone, stageNotFound, pushEndpoint])

  const triggerCallFeedback = useCallback(({ canal, numeroLlamado, boxNumero, intentos }) => {
    const cleanTurn = normalizeTurnInput(numeroLlamado) || trackedTurnoRef.current
    const attemptCount = Number(intentos) || 1
    const alertKey = `${canal}:${cleanTurn}:${attemptCount}:${boxNumero || ''}`

    if (lastAlertKeyRef.current === alertKey) {
      return
    }
    lastAlertKeyRef.current = alertKey

    setLiveAlert({
      canal,
      numero_llamado: cleanTurn,
      box_numero: boxNumero || null,
      intentos_llamado: attemptCount
    })

    if (!soundMutedRef.current) {
      playMonitorChime(canal === 'box' ? 'box' : 'admision', 0.9).catch(() => {})
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([300, 150, 300, 150, 400])
      } catch {
        // Ignorar si el navegador bloquea vibración sin gesto reciente
      }
    }
  }, [])

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchPublicMonitorSnapshotApi()
      setSnapshot(data)
    } catch {
      // Mantener último snapshot conocido ante fallos transitorios de red
    }
  }, [])

  const loadMiTurno = useCallback(
    async (turnoToFetch, { showSpinner = true } = {}) => {
      const target = normalizeTurnInput(turnoToFetch || trackedTurnoRef.current)
      if (!target) {
        setMiTurnoData(null)
        return
      }

      if (showSpinner) {
        setMiTurnoLoading(true)
      }
      setMiTurnoError('')
      try {
        const data = await fetchMiTurnoApi(target)
        if (trackedTurnoRef.current !== target) return
        setMiTurnoData(data)

        const stage = resolveStagePresentation(data, target)
        if (stage.tone === 'finished' && !stage.notFound) {
          saveStoredTurn('')
          setPushSubscribedTurn('')
        } else if (stage.isCalling) {
          triggerCallFeedback({
            canal: stage.canal || 'admision',
            numeroLlamado: target,
            boxNumero: stage.boxNumero,
            intentos: stage.intentos
          })
        }
      } catch (err) {
        if (trackedTurnoRef.current !== target) return
        if (err?.status === 404) {
          setMiTurnoData({ encontrado: false, numero_llamado: target })
        } else {
          setMiTurnoError(err?.message || 'No se pudo actualizar el estado de tu turno.')
        }
      } finally {
        if (trackedTurnoRef.current === target) {
          setMiTurnoLoading(false)
        }
      }
    },
    [triggerCallFeedback]
  )

  // Hidratación inicial
  useEffect(() => {
    let active = true
    const hydrate = async () => {
      await Promise.resolve()
      if (!active) return
      loadSnapshot()
      if (trackedTurno) {
        loadMiTurno(trackedTurno, { showSpinner: false })
      }
    }
    hydrate()
    return () => {
      active = false
    }
  }, [loadSnapshot, loadMiTurno, trackedTurno])

  // WebSocket público (sin PHI)
  useEffect(() => {
    const wsClient = createMonitorWebSocket('publico', {
      onStatusChange: (status) => {
        setWsStatus(status)
        if (status === 'connected') {
          loadSnapshot()
          if (trackedTurnoRef.current) {
            loadMiTurno(trackedTurnoRef.current)
          }
        }
      },
      onMessage: (msg) => {
        const eventType = msg?.event || msg?.action || msg?.type
        if (!eventType) return

        const payload =
          msg?.data && typeof msg.data === 'object' && !Array.isArray(msg.data)
            ? { ...msg.data, ...msg }
            : msg

        if (eventType === 'MONITOR_CALL') {
          const calledTurn = normalizeTurnInput(
            payload.numero_llamado || payload.num_totem || payload.turno_numero || ''
          )
          const currentTracked = trackedTurnoRef.current

          if (currentTracked && calledTurn && calledTurn === currentTracked) {
            const boxNum = payload.box_numero ?? payload.box ?? null
            const canal = payload.canal === 'box' || boxNum != null ? 'box' : 'admision'
            triggerCallFeedback({
              canal,
              numeroLlamado: calledTurn,
              boxNumero: boxNum,
              intentos: payload.intentos_llamado ?? payload.intento ?? 1
            })
            setActiveTab(canal === 'box' ? 'boxes' : 'admision')
            loadMiTurno(currentTracked)
          }

          loadSnapshot()
          return
        }

        if (eventType === 'MONITOR_STATUS_CHANGED' || eventType === 'MONITOR_CONFIG_UPDATED') {
          loadSnapshot()
          const targetTurn = normalizeTurnInput(
            payload.numero_llamado || payload.num_totem || payload.turno_numero || ''
          )
          if (
            trackedTurnoRef.current &&
            (!targetTurn || targetTurn === trackedTurnoRef.current)
          ) {
            loadMiTurno(trackedTurnoRef.current)
          }
        }
      }
    })

    return () => {
      wsClient.close()
    }
  }, [loadMiTurno, loadSnapshot, triggerCallFeedback])

  // Fallback de sondeo si WebSocket no está conectado
  useEffect(() => {
    if (wsStatus === 'connected') return undefined

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      loadSnapshot()
      if (trackedTurnoRef.current) {
        loadMiTurno(trackedTurnoRef.current)
      }
    }, FALLBACK_POLL_MS)

    return () => window.clearInterval(timer)
  }, [wsStatus, loadSnapshot, loadMiTurno])

  // Screen Wake Lock + re-adquisición / resincronización en visibilitychange
  useEffect(() => {
    let active = true

    const releaseWakeLock = async () => {
      if (wakeLockRef.current) {
        const currentLock = wakeLockRef.current
        wakeLockRef.current = null
        try {
          await currentLock.release()
        } catch {
          // Ignorar si ya fue liberado por el sistema
        }
      }
      if (active) setWakeLockActive(false)
    }

    const requestWakeLock = async () => {
      if (!trackedTurno || document.visibilityState !== 'visible') return
      if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock?.request) {
        return
      }
      if (wakeLockRef.current) return

      try {
        const sentinel = await navigator.wakeLock.request('screen')
        if (!active || !trackedTurnoRef.current) {
          sentinel.release().catch(() => {})
          return
        }
        wakeLockRef.current = sentinel
        setWakeLockActive(true)
        sentinel.addEventListener('release', () => {
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null
          }
          if (active) setWakeLockActive(false)
        })
      } catch {
        if (active) setWakeLockActive(false)
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && trackedTurnoRef.current) {
        requestWakeLock()
        loadSnapshot()
        loadMiTurno(trackedTurnoRef.current)
      }
    }

    if (trackedTurno) {
      requestWakeLock()
    } else {
      releaseWakeLock()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      active = false
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      releaseWakeLock()
    }
  }, [trackedTurno, loadSnapshot, loadMiTurno])

  const handleSelectPrefix = (code) => {
    if (trackedTurno) return
    setSelectedPrefix(code)
    setFormError('')
  }

  const handleNumberChange = (e) => {
    if (trackedTurno) return
    const value = e.target.value
    setFormError('')

    const fullMatch = value.trim().match(/^(ext|g|med|csl)[\s\-_]*0*(\d+)$/i)
    if (fullMatch) {
      const normalized = normalizeTurnInput(value)
      const parts = splitTurnParts(normalized)
      setSelectedPrefix(parts.prefix)
      setNumberInput(parts.number)
      return
    }

    setNumberInput(value.replace(/\D/g, '').slice(0, 4))
  }

  const handleTrackSubmit = (e) => {
    e.preventDefault()
    if (trackedTurno) return
    setFormError('')

    const raw = numberInput.trim()
    if (!raw) {
      setFormError('Ingresá el número de tu turno.')
      return
    }

    const hasPrefix = /^(ext|g|med|csl)/i.test(raw)
    const candidate = hasPrefix ? raw : `${selectedPrefix}-${raw.replace(/^0+/, '') || raw}`
    const normalized = normalizeTurnInput(candidate)

    if (!VALID_TURN_REGEX.test(normalized)) {
      setFormError('Código inválido. Elegí una categoría e ingresá un número (ej: 01).')
      return
    }

    const parts = splitTurnParts(normalized)
    setSelectedPrefix(parts.prefix)
    setNumberInput(parts.number)
    lastAlertKeyRef.current = ''
    unsubscribedFinishedTurnRef.current = ''
    setMiTurnoData(null)
    setPushMessage('')

    // Desbloquear Web Audio con el gesto del usuario
    if (!soundMutedRef.current) {
      playMonitorChime('admision', 0.001).catch(() => {})
    }

    setTrackedTurno(normalized)
    saveStoredTurn(normalized)
    setSearchParams({ turno: normalized }, { replace: true })
  }

  const handleStopTracking = async () => {
    const prevTurn = trackedTurno
    if (pushEndpoint && prevTurn && unsubscribedFinishedTurnRef.current !== prevTurn) {
      try {
        await unsubscribePushApi(pushEndpoint, prevTurn)
      } catch {
        // Ignorar error de red al limpiar suscripción
      }
    }

    lastAlertKeyRef.current = ''
    unsubscribedFinishedTurnRef.current = ''
    setTrackedTurno('')
    setMiTurnoData(null)
    setMiTurnoError('')
    setPushSubscribedTurn('')
    setPushMessage('')
    setLiveAlert(null)
    saveStoredTurn('')
    setSearchParams({}, { replace: true })
  }

  const handleToggleSound = () => {
    const nextMuted = !soundMuted
    setSoundMuted(nextMuted)
    if (!nextMuted) {
      playMonitorChime('admision', 0.4).catch(() => {})
    }
  }

  const handleEnablePush = async () => {
    if (!isSecureContext || !supportsWebPush) return
    setPushLoading(true)
    setPushMessage('')

    try {
      let resolvedVapidKey = String(vapidPublicKey || '').trim()
      if (!resolvedVapidKey) {
        try {
          const freshSnapshot = await fetchPublicMonitorSnapshotApi()
          setSnapshot(freshSnapshot)
          resolvedVapidKey = String(freshSnapshot?.vapid_public_key || '').trim()
        } catch {
          // Manejado abajo si sigue vacío
        }
      }

      if (!resolvedVapidKey) {
        setPushMessage(
          'Las notificaciones push del servidor aún no están configuradas (faltan claves VAPID en el servidor).'
        )
        return
      }

      const registration = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready

      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushPermissionReady(false)
        setPushMessage(
          'Permiso de notificaciones no otorgado. Habilitalo desde la configuración del navegador.'
        )
        return
      }

      const applicationServerKey = urlBase64ToUint8Array(resolvedVapidKey)
      let subscription = await registration.pushManager.getSubscription()

      if (subscription && subscription.options?.applicationServerKey) {
        const currentKeyBytes = new Uint8Array(subscription.options.applicationServerKey)
        if (!uint8ArraysEqual(currentKeyBytes, applicationServerKey)) {
          await subscription.unsubscribe()
          subscription = null
        }
      }

      if (!subscription) {
        try {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey
          })
        } catch (subErr) {
          if (subErr?.name === 'InvalidStateError') {
            const staleSub = await registration.pushManager.getSubscription()
            if (staleSub) {
              await staleSub.unsubscribe()
            }
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey
            })
          } else {
            throw subErr
          }
        }
      }

      setPushEndpoint(subscription.endpoint || '')
      setPushPermissionReady(true)

      const currentTurn = trackedTurnoRef.current
      const canBindCurrentTurn =
        Boolean(currentTurn) && stageTone !== 'finished' && stageTone !== 'cancelled'

      if (canBindCurrentTurn) {
        await subscribePushApi(currentTurn, subscription)
        setPushSubscribedTurn(currentTurn)
        setPushMessage(`Notificaciones en segundo plano activadas para ${currentTurn}.`)

        try {
          await registration.showNotification('SGTP · Notificaciones activadas', {
            body: `Te avisaremos cuando llamen al turno ${currentTurn}`,
            tag: 'sgtp-push-ready'
          })
        } catch {
          // Algunas plataformas restringen showNotification fuera del evento push
        }
      } else {
        setPushSubscribedTurn('')
        setPushMessage(
          'Notificaciones listas. Ahora ingresá tu turno abajo para recibir avisos.'
        )
      }
    } catch (err) {
      setPushMessage(
        err?.message || 'No se pudieron activar las notificaciones en este dispositivo.'
      )
    } finally {
      setPushLoading(false)
    }
  }

  const handleDisablePush = async () => {
    setPushLoading(true)
    try {
      let endpointToUnsubscribe = pushEndpoint
      let browserSubscription = null

      if (isSecureContext && supportsWebPush) {
        try {
          const registration = await navigator.serviceWorker.getRegistration('/sw.js')
          browserSubscription = await registration?.pushManager?.getSubscription()
          if (!endpointToUnsubscribe && browserSubscription?.endpoint) {
            endpointToUnsubscribe = browserSubscription.endpoint
          }
        } catch {
          // Ignorar error al consultar Service Worker
        }
      }

      if (endpointToUnsubscribe) {
        if (trackedTurno) {
          await unsubscribePushApi(endpointToUnsubscribe, trackedTurno)
        } else {
          await unsubscribePushApi(endpointToUnsubscribe, '').catch(() => {})
        }
      }

      if (browserSubscription) {
        await browserSubscription.unsubscribe().catch(() => {})
      }

      setPushSubscribedTurn('')
      setPushPermissionReady(false)
      setPushEndpoint('')
      setPushMessage('Notificaciones en segundo plano desactivadas.')
    } catch {
      setPushMessage('No se pudo desactivar la notificación en este momento.')
    } finally {
      setPushLoading(false)
    }
  }

  const admisionData = useMemo(() => extractAreaSnapshot(snapshot, 'admision'), [snapshot])
  const boxesData = useMemo(() => extractAreaSnapshot(snapshot, 'boxes'), [snapshot])
  const currentTabData = activeTab === 'admision' ? admisionData : boxesData

  const isFormLocked = Boolean(trackedTurno)
  const activePrefixTone = useMemo(() => {
    const found = TURN_PREFIXES.find((item) => item.code === selectedPrefix)
    return found ? found.tone : 'extraccion'
  }, [selectedPrefix])

  const isPushActiveForCurrentTurn = Boolean(
    trackedTurno &&
      pushSubscribedTurn === trackedTurno &&
      stageTone !== 'finished' &&
      stageTone !== 'cancelled'
  )
  const isPushReadyWithoutTurn = Boolean(pushPermissionReady && !isPushActiveForCurrentTurn)
  const visiblePushMessage =
    pushMessage ||
    (isPushReadyWithoutTurn && !trackedTurno
      ? 'Notificaciones listas. Ahora ingresá tu turno abajo para recibir avisos.'
      : '')

  return (
    <div className="mi-turno-page">
      <div className="mi-turno-shell">
        {/* 1. Cabecera */}
        <header className="mi-turno-header">
          <div className="mi-turno-brand">
            <div className="mi-turno-brand__logo" aria-hidden="true">
              <Activity size={22} />
            </div>
            <div>
              <h1 className="mi-turno-brand__title">SGTP · Mi Turno</h1>
              <p className="mi-turno-brand__subtitle">Seguimiento en vivo en sala de espera</p>
            </div>
          </div>

          <div className="mi-turno-header__actions">
            <span
              className={`mi-turno-status-dot ${
                wsStatus === 'connected'
                  ? 'mi-turno-status-dot--live'
                  : 'mi-turno-status-dot--offline'
              }`}
              title={wsStatus === 'connected' ? 'Conectado en tiempo real' : 'Actualización periódica'}
            >
              {wsStatus === 'connected' ? <Wifi size={13} /> : <WifiOff size={13} />}
              {wsStatus === 'connected' ? 'En vivo' : 'Sincronizando'}
            </span>

            <button
              type="button"
              onClick={handleToggleSound}
              className={`mi-turno-icon-btn ${soundMuted ? 'mi-turno-icon-btn--muted' : ''}`}
              aria-label={soundMuted ? 'Activar sonido de aviso' : 'Silenciar sonido de aviso'}
              title={soundMuted ? 'Activar sonido' : 'Silenciar sonido'}
            >
              {soundMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          </div>
        </header>

        {/* 2. Tarjeta independiente superior: Activar notificaciones */}
        <section className="mi-turno-card mi-turno-push-card" aria-label="Notificaciones de aviso">
          {!isSecureContext ? (
            <div className="mi-turno-https-tip">
              <AlertTriangle size={18} />
              <span>
                Para activar notificaciones con pantalla bloqueada, abrí este enlace desde HTTPS.
              </span>
            </div>
          ) : supportsWebPush ? (
            <>
              {isPushActiveForCurrentTurn ? (
                <button
                  type="button"
                  className="mi-turno-push-btn mi-turno-push-btn--active"
                  onClick={handleDisablePush}
                  disabled={pushLoading}
                >
                  <BellOff size={18} />
                  {pushLoading
                    ? 'Actualizando...'
                    : `Notificaciones activas para ${trackedTurno} (desactivar)`}
                </button>
              ) : isPushReadyWithoutTurn ? (
                <button
                  type="button"
                  className="mi-turno-push-btn mi-turno-push-btn--active"
                  onClick={handleDisablePush}
                  disabled={pushLoading}
                >
                  <BellOff size={18} />
                  {pushLoading ? 'Actualizando...' : 'Notificaciones listas (desactivar)'}
                </button>
              ) : (
                <button
                  type="button"
                  className="mi-turno-push-btn"
                  onClick={handleEnablePush}
                  disabled={pushLoading}
                >
                  <Bell size={18} />
                  {pushLoading
                    ? 'Activando notificaciones...'
                    : 'Activar notificaciones en segundo plano'}
                </button>
              )}

              {visiblePushMessage && (
                <div className="mi-turno-push-status">{visiblePushMessage}</div>
              )}
            </>
          ) : isIosDevice ? (
            <div className="mi-turno-ios-tip">
              <Info size={18} />
              <span>
                En iPhone mantené esta pantalla abierta para escuchar el aviso, o agregala a la
                pantalla de inicio para habilitar notificaciones.
              </span>
            </div>
          ) : (
            <div className="mi-turno-ios-tip">
              <Info size={18} />
              <span>
                Mantené esta pantalla abierta para ver y escuchar el aviso cuando te llamen.
              </span>
            </div>
          )}
        </section>

        {/* 3. Tarjeta: Seguí tu turno */}
        <section className="mi-turno-card" aria-labelledby="seguir-turno-title">
          <h2 id="seguir-turno-title" className="mi-turno-card__title">
            Seguí tu turno
          </h2>
          <p className="mi-turno-card__hint">
            Elegí la categoría de tu ticket e ingresá solo el número (ej: 01).
          </p>

          <div className="mi-turno-prefixes" role="group" aria-label="Prefijos de turno">
            {TURN_PREFIXES.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => handleSelectPrefix(item.code)}
                disabled={isFormLocked}
                className={`mi-turno-prefix-pill mi-turno-prefix-pill--${item.tone} ${
                  selectedPrefix === item.code ? 'mi-turno-prefix-pill--active' : ''
                }`}
                aria-pressed={selectedPrefix === item.code}
              >
                <span className="mi-turno-prefix-pill__code">{item.code}</span>
                <span className="mi-turno-prefix-pill__label">{item.label}</span>
              </button>
            ))}
          </div>

          <form
            className={`mi-turno-form ${isFormLocked ? 'mi-turno-form--locked' : ''}`}
            onSubmit={handleTrackSubmit}
            noValidate
          >
            <div className="mi-turno-input-row">
              <div className="mi-turno-input-wrap">
                <span
                  className={`mi-turno-input-prefix-badge mi-turno-input-prefix-badge--${activePrefixTone}`}
                >
                  {selectedPrefix}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  autoComplete="off"
                  className="mi-turno-input"
                  value={numberInput}
                  onChange={handleNumberChange}
                  placeholder="Ej: 01"
                  aria-label="Número de turno"
                  disabled={isFormLocked}
                />
              </div>

              <button
                type="submit"
                className="mi-turno-submit-btn"
                disabled={isFormLocked}
              >
                <Search size={17} />
                Seguir
              </button>
            </div>

            {isFormLocked && (
              <div className="mi-turno-form-lock-hint" role="status">
                <Info size={16} aria-hidden="true" />
                <span>
                  Estás siguiendo el turno <strong>{trackedTurno}</strong>. Para cambiar de turno,
                  tocá «Quitar» abajo.
                </span>
              </div>
            )}

            {formError && (
              <div className="mi-turno-form-error" role="alert">
                {formError}
              </div>
            )}
          </form>
        </section>

        {/* 4. Tarjeta de estado personal */}
        {trackedTurno && stageInfo && (
          <section
            className={`mi-turno-card mi-turno-personal mi-turno-personal--${stageInfo.tone}`}
            aria-live="polite"
          >
            <div className="mi-turno-personal__top">
              <div>
                <div className="mi-turno-personal__label">Tu turno seguido</div>
                <div className="mi-turno-personal__code-row">
                  <span className="mi-turno-personal__code">{trackedTurno}</span>
                  {stageInfo.intentos > 1 && (
                    <span
                      className={`mi-turno-recall-badge ${
                        stageInfo.intentos >= 3 ? 'mi-turno-recall-badge--last' : ''
                      }`}
                    >
                      {stageInfo.intentos >= 3
                        ? '3° llamado · Último aviso'
                        : `${stageInfo.intentos}° llamado`}
                    </span>
                  )}
                </div>
              </div>

              <div className="mi-turno-personal__actions">
                <button
                  type="button"
                  onClick={() => loadMiTurno(trackedTurno)}
                  className="mi-turno-mini-btn"
                  disabled={miTurnoLoading}
                  title="Actualizar estado"
                >
                  <RefreshCw size={14} />
                  {miTurnoLoading ? '...' : 'Actualizar'}
                </button>
                <button
                  type="button"
                  onClick={handleStopTracking}
                  className="mi-turno-mini-btn mi-turno-mini-btn--danger"
                  title="Dejar de seguir este turno"
                >
                  <Trash2 size={14} />
                  Quitar
                </button>
              </div>
            </div>

            <div className={`mi-turno-stage-banner mi-turno-stage-banner--${stageInfo.tone}`}>
              <span className="mi-turno-stage-banner__icon" aria-hidden="true">
                {stageInfo.tone === 'calling' && <BellRing size={26} />}
                {stageInfo.tone === 'waiting' && <Clock size={26} />}
                {stageInfo.tone === 'finished' &&
                  (stageInfo.notFound ? <AlertTriangle size={26} /> : <CheckCircle2 size={26} />)}
                {stageInfo.tone === 'cancelled' && <XCircle size={26} />}
              </span>
              <div className="mi-turno-stage-banner__text">
                <div className="mi-turno-stage-banner__title">{stageInfo.title}</div>
                <div className="mi-turno-stage-banner__desc">{stageInfo.description}</div>
              </div>
            </div>

            {miTurnoError && (
              <div className="mi-turno-form-error" style={{ marginTop: '0.65rem' }}>
                {miTurnoError}
              </div>
            )}

            <div className="mi-turno-meta-row">
              {wakeLockActive && (
                <span className="mi-turno-chip mi-turno-chip--wakelock">
                  <Smartphone size={13} />
                  Pantalla activa mientras esperás
                </span>
              )}
              {!soundMuted && (
                <span className="mi-turno-chip">
                  <Volume2 size={13} />
                  Aviso sonoro listo
                </span>
              )}
            </div>
          </section>
        )}

        {/* Pestañas de sala: Admisión | Boxes */}
        <section className="mi-turno-card mi-turno-tabs-card" aria-label="Llamados en sala">
          <div className="mi-turno-tabs" role="tablist" aria-label="Sectores de llamado">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'admision'}
              onClick={() => setActiveTab('admision')}
              className={`mi-turno-tab ${activeTab === 'admision' ? 'mi-turno-tab--active' : ''}`}
            >
              Admisión
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'boxes'}
              onClick={() => setActiveTab('boxes')}
              className={`mi-turno-tab ${activeTab === 'boxes' ? 'mi-turno-tab--active' : ''}`}
            >
              Boxes
            </button>
          </div>

          {/* Llamado activo del sector */}
          <div
            className={`mi-turno-active-call ${
              activeTab === 'boxes' ? 'mi-turno-active-call--box' : ''
            }`}
          >
            <div className="mi-turno-active-call__label">
              {activeTab === 'admision' ? 'Llamado actual en Admisión' : 'Llamado actual en Boxes'}
            </div>

            {currentTabData.active && currentTabData.active.numero_llamado ? (
              <div className="mi-turno-active-call__main">
                <div>
                  <div className="mi-turno-active-call__turn">
                    {currentTabData.active.numero_llamado}
                  </div>
                  {Number(currentTabData.active.intentos_llamado) > 1 && (
                    <div
                      style={{
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        marginTop: '0.2rem',
                        color: '#fde68a'
                      }}
                    >
                      {Number(currentTabData.active.intentos_llamado) >= 3
                        ? '3° llamado · Último aviso'
                        : `${currentTabData.active.intentos_llamado}° llamado`}
                    </div>
                  )}
                </div>
                <div className="mi-turno-active-call__dest">
                  {formatDestinationLabel(currentTabData.active, activeTab)}
                </div>
              </div>
            ) : (
              <div className="mi-turno-active-call__empty">
                Sin llamado activo en este momento.
              </div>
            )}
          </div>

          {/* Historial unificado de los últimos 8 llamados (incluye cancelados en rojo) */}
          <div className="mi-turno-history-header">
            <h3 className="mi-turno-history-title">Últimos 8 llamados</h3>
            <span className="mi-turno-history-count">
              {currentTabData.history.length} / 8
            </span>
          </div>

          {currentTabData.history.length > 0 ? (
            <ul className="mi-turno-history-list">
              {currentTabData.history.map((item, idx) => {
                const cancelled = isCancelledStatus(item.estado)
                const calling = isCallingStatus(item.estado)
                const isMine =
                  Boolean(trackedTurno) &&
                  normalizeTurnInput(item.numero_llamado) === trackedTurno

                return (
                  <li
                    key={`${item.numero_llamado || 'turno'}-${item.destino || item.box_numero || idx}-${idx}`}
                    className={`mi-turno-history-item ${
                      cancelled ? 'mi-turno-history-item--cancelled' : ''
                    } ${isMine ? 'mi-turno-history-item--mine' : ''}`}
                  >
                    <span className="mi-turno-history-item__turn">{item.numero_llamado}</span>
                    <span className="mi-turno-history-item__dest">
                      {formatDestinationLabel(item, activeTab)}
                    </span>
                    <span
                      className={`mi-turno-history-badge ${
                        cancelled
                          ? 'mi-turno-history-badge--cancelled'
                          : calling
                            ? 'mi-turno-history-badge--calling'
                            : 'mi-turno-history-badge--done'
                      }`}
                    >
                      {formatEstadoLabel(item.estado)}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="mi-turno-history-empty">
              Todavía no hay llamados registrados en este sector hoy.
            </div>
          )}
        </section>
      </div>

      {/* Modal de alerta en pantalla completa cuando llaman al turno seguido */}
      {liveAlert && (
        <div
          className="mi-turno-alert-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mi-turno-alert-title"
        >
          <div
            className={`mi-turno-alert-modal ${
              liveAlert.canal === 'admision' ? 'mi-turno-alert-modal--admision' : ''
            }`}
          >
            <div className="mi-turno-alert-modal__icon" aria-hidden="true">
              <BellRing size={34} />
            </div>

            <div className="mi-turno-alert-modal__turn">{liveAlert.numero_llamado}</div>

            <h2 id="mi-turno-alert-title" className="mi-turno-alert-modal__title">
              {liveAlert.canal === 'box'
                ? liveAlert.box_numero
                  ? `¡PASÁ AL BOX ${liveAlert.box_numero}!`
                  : '¡PASÁ AL BOX!'
                : '¡TE LLAMAN A ADMISIÓN!'}
            </h2>

            <p className="mi-turno-alert-modal__subtitle">
              {liveAlert.intentos_llamado >= 3
                ? 'Último aviso · Acercate de inmediato.'
                : liveAlert.intentos_llamado === 2
                  ? 'Segundo llamado · Acercate ahora.'
                  : liveAlert.canal === 'box'
                    ? 'Dirigite al box indicado para tu atención.'
                    : 'Acercate al mostrador de recepción con tu DNI.'}
            </p>

            <button
              type="button"
              className="mi-turno-alert-modal__btn"
              onClick={() => setLiveAlert(null)}
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
