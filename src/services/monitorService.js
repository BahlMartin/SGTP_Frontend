import ENVIRONMENT from '../config/enviroment.config'
import apiClient from './apiClient'

export const MONITOR_BOX_TOKEN_KEY = 'sgtp_monitor_box_token'

const BASE_API_URL = (ENVIRONMENT.URL_API || '/api').replace(/\/+$/, '')
const WS_HEARTBEAT_INTERVAL_MS = 25000
const WS_RECONNECT_DELAYS_MS = [3000, 6000, 12000, 25000]

const CANONICAL_PREFIXES = {
  ext: 'Ext',
  g: 'G',
  med: 'Med',
  csl: 'Csl'
}

/**
 * Obtiene el token de acceso del Monitor de Box desde localStorage.
 */
export function getMonitorBoxToken() {
  try {
    const token = localStorage.getItem(MONITOR_BOX_TOKEN_KEY)
    return token && typeof token === 'string' && token.trim() ? token.trim() : null
  } catch {
    return null
  }
}

/**
 * Guarda el token de acceso del Monitor de Box en localStorage.
 */
export function setMonitorBoxToken(token) {
  try {
    if (!token) {
      localStorage.removeItem(MONITOR_BOX_TOKEN_KEY)
      return
    }
    localStorage.setItem(MONITOR_BOX_TOKEN_KEY, String(token).trim())
  } catch {
    // Ignore storage errors
  }
}

/**
 * Elimina el token del Monitor de Box de localStorage.
 */
export function clearMonitorBoxToken() {
  try {
    localStorage.removeItem(MONITOR_BOX_TOKEN_KEY)
  } catch {
    // Ignore storage errors
  }
}

/**
 * Normaliza entradas de turno de usuario/QR al formato canónico:
 * 'ext1' / 'EXT 01' / 'ext-1' -> 'Ext-01'
 * 'g2' -> 'G-02'
 * 'med3' -> 'Med-03'
 * 'csl4' -> 'Csl-04'
 */
export function normalizeTurnInput(raw) {
  const input = String(raw || '').trim()
  if (!input) return ''

  const match = input.match(/^(ext|g|med|csl)[\s\-_]*0*(\d+)$/i)
  if (!match) {
    return input
  }

  const prefix = CANONICAL_PREFIXES[match[1].toLowerCase()]
  const numStr = match[2].padStart(2, '0')
  return `${prefix}-${numStr}`
}

function buildMonitorWsUrl(channel) {
  if (!ENVIRONMENT.URL_WS) return ''
  const cleanBase = ENVIRONMENT.URL_WS.replace(/\/+$/, '')
  const subPath = channel === 'box' || channel === 'monitor-box'
    ? 'monitor-box/'
    : 'monitor-publico/'

  if (cleanBase.endsWith('/ws')) {
    return `${cleanBase}/${subPath}`
  }
  return `${cleanBase}/ws/${subPath}`
}

/**
 * Crea una conexión WebSocket dedicada para monitores de sala o seguimiento móvil.
 * - channel: 'publico' | 'box'
 * - Envía { type: 'MONITOR_AUTH', token } al abrir cuando channel === 'box'
 * - Envía { type: 'ping' } cada 25s
 * - Reconecta con backoff [3000, 6000, 12000, 25000]
 * - Se detiene e invoca onAuthError ante cierre 4003 o evento MONITOR_TOKEN_REVOKED
 */
export function createMonitorWebSocket(channel, {
  token = null,
  onMessage = null,
  onAuthError = null,
  onStatusChange = null
} = {}) {
  const wsUrl = buildMonitorWsUrl(channel)
  if (!wsUrl || typeof WebSocket === 'undefined') {
    onStatusChange?.('disabled')
    return {
      close: () => {},
      send: () => {},
      reconnect: () => {}
    }
  }

  let socket = null
  let heartbeatId = null
  let reconnectTimeoutId = null
  let reconnectAttempt = 0
  let closedByClient = false
  let stoppedOnAuthError = false

  const clearTimers = () => {
    if (heartbeatId) {
      clearInterval(heartbeatId)
      heartbeatId = null
    }
    if (reconnectTimeoutId) {
      clearTimeout(reconnectTimeoutId)
      reconnectTimeoutId = null
    }
  }

  const connect = () => {
    if (closedByClient || stoppedOnAuthError) return
    clearTimers()
    onStatusChange?.(reconnectAttempt > 0 ? 'reconnecting' : 'connecting')

    const ws = new WebSocket(wsUrl)
    socket = ws

    ws.onopen = () => {
      if (closedByClient || socket !== ws) return
      reconnectAttempt = 0

      if (channel === 'box' || channel === 'monitor-box') {
        const authToken = token || getMonitorBoxToken() || ''
        ws.send(JSON.stringify({
          type: 'MONITOR_AUTH',
          token: authToken
        }))
      }

      onStatusChange?.('connected')

      heartbeatId = setInterval(() => {
        if (socket === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping', timestamp: Date.now() }))
        }
      }, WS_HEARTBEAT_INTERVAL_MS)
    }

    ws.onmessage = (event) => {
      if (closedByClient || socket !== ws) return

      let parsed = event.data
      try {
        parsed = JSON.parse(event.data)
      } catch {
        return
      }

      if (!parsed || typeof parsed !== 'object') return
      if (parsed.type === 'pong') return

      const eventName = parsed.event || parsed.action || parsed.type
      if (!parsed.event && eventName) parsed.event = eventName
      if (!parsed.action && eventName) parsed.action = eventName

      if (
        eventName === 'MONITOR_TOKEN_REVOKED' ||
        parsed.type === 'MONITOR_AUTH_ERROR' ||
        parsed.type === 'AUTH_ERROR'
      ) {
        stoppedOnAuthError = true
        clearTimers()
        onStatusChange?.('auth_error')
        onAuthError?.(parsed)
        try {
          ws.close(4003, 'Monitor token revoked or invalid')
        } catch {
          // Ignore close error
        }
        return
      }

      if (parsed.type === 'MONITOR_AUTH_SUCCESS' || parsed.type === 'AUTH_SUCCESS') {
        onStatusChange?.('authenticated')
        return
      }

      onMessage?.(parsed)
    }

    ws.onclose = (event) => {
      if (heartbeatId) {
        clearInterval(heartbeatId)
        heartbeatId = null
      }
      if (closedByClient || socket !== ws) return

      if (event.code === 4003) {
        stoppedOnAuthError = true
        clearTimers()
        onStatusChange?.('auth_error')
        onAuthError?.({ code: 4003, reason: event.reason || 'Acceso no autorizado' })
        return
      }

      if (stoppedOnAuthError) return

      const delay = WS_RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, WS_RECONNECT_DELAYS_MS.length - 1)]
      reconnectAttempt += 1
      onStatusChange?.('reconnecting')

      reconnectTimeoutId = setTimeout(() => {
        connect()
      }, delay)
    }

    ws.onerror = () => {
      if (closedByClient || socket !== ws) return
      try {
        ws.close()
      } catch {
        // Ignore close error
      }
    }
  }

  connect()

  return {
    close: () => {
      closedByClient = true
      clearTimers()
      onStatusChange?.('disconnected')
      if (socket) {
        const current = socket
        socket = null
        try {
          current.close()
        } catch {
          // Ignore close error
        }
      }
    },
    send: (payload) => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(typeof payload === 'string' ? payload : JSON.stringify(payload))
      }
    },
    reconnect: () => {
      if (closedByClient) return
      stoppedOnAuthError = false
      reconnectAttempt = 0
      if (socket) {
        try {
          socket.close()
        } catch {
          // Ignore
        }
      }
      connect()
    }
  }
}

async function parsePublicJsonResponse(response) {
  const contentType = response.headers.get('content-type') || ''
  let data = null

  if (contentType.includes('application/json')) {
    try {
      data = await response.json()
    } catch {
      data = null
    }
  } else {
    try {
      const text = await response.text()
      data = text ? { detail: text } : {}
    } catch {
      data = {}
    }
  }

  return data
}

async function publicFetchJson(path, options = {}) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const response = await fetch(`${BASE_API_URL}${cleanPath}`, {
    cache: 'no-store',
    ...options,
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  })

  const data = await parsePublicJsonResponse(response)
  if (!response.ok) {
    const errMsg = data?.detail || data?.error || data?.mensaje || `Error HTTP ${response.status}`
    const err = new Error(errMsg)
    err.status = response.status
    err.data = data
    throw err
  }

  return data
}

/**
 * Snapshot público para Monitor de Admisión y Mi Turno (sin PHI).
 */
export async function fetchPublicMonitorSnapshotApi() {
  return publicFetchJson('/monitores/publico/snapshot/', { method: 'GET' })
}

/**
 * Estado en tiempo real de un turno específico para /mi-turno (sin PHI).
 */
export async function fetchMiTurnoApi(turno) {
  const normalized = normalizeTurnInput(turno)
  const query = encodeURIComponent(normalized || String(turno || '').trim())
  return publicFetchJson(`/monitores/publico/mi-turno/?turno=${query}`, { method: 'GET' })
}

/**
 * Suscribe un dispositivo móvil a notificaciones Web Push para un turno.
 */
export async function subscribePushApi(numeroLlamado, subscription) {
  const normalized = normalizeTurnInput(numeroLlamado) || String(numeroLlamado || '').trim()
  const subJson = typeof subscription?.toJSON === 'function' ? subscription.toJSON() : subscription
  return publicFetchJson('/monitores/push/suscribir/', {
    method: 'POST',
    body: JSON.stringify({
      numero_llamado: normalized,
      subscription: subJson,
      endpoint: subJson?.endpoint,
      p256dh: subJson?.keys?.p256dh,
      auth: subJson?.keys?.auth
    })
  })
}

/**
 * Cancela la suscripción Web Push de un dispositivo.
 */
export async function unsubscribePushApi(endpoint, numeroLlamado = '') {
  const normalized = numeroLlamado ? normalizeTurnInput(numeroLlamado) : ''
  return publicFetchJson('/monitores/push/desuscribir/', {
    method: 'POST',
    body: JSON.stringify({
      endpoint,
      ...(normalized ? { numero_llamado: normalized } : {})
    })
  })
}

/**
 * Consulta si el Monitor de Box tiene clave configurada y si está bloqueado.
 */
export async function fetchMonitorBoxAccessStatusApi() {
  return publicFetchJson('/monitores/box/estado-acceso/', { method: 'GET' })
}

/**
 * Desbloquea el Monitor de Box con la clave configurada por Jefatura.
 * Devuelve { ok, status, data } sin disparar eventos de sesión de staff en 401/423/400.
 */
export async function unlockMonitorBoxApi(clave) {
  const response = await fetch(`${BASE_API_URL}/monitores/box/desbloquear-pantalla/`, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ clave: String(clave || '') })
  })

  const data = await parsePublicJsonResponse(response)
  return {
    ok: response.ok,
    status: response.status,
    data
  }
}

/**
 * Snapshot del Monitor de Box autenticado mediante X-Monitor-Token.
 */
export async function fetchMonitorBoxSnapshotApi(tokenOverride = null) {
  const token = tokenOverride || getMonitorBoxToken() || ''
  return publicFetchJson('/monitores/box/snapshot/', {
    method: 'GET',
    headers: {
      'X-Monitor-Token': token
    }
  })
}

/**
 * Construye la URL pública para el audio MP3 de llamado en Admisión.
 */
export function getTtsAdmisionUrl(turno, intento = 1) {
  const normalized = normalizeTurnInput(turno) || String(turno || '').trim()
  return `${BASE_API_URL}/monitores/tts/admision/?turno=${encodeURIComponent(normalized)}&intento=${encodeURIComponent(intento)}`
}

/**
 * Descarga el audio MP3 de llamado en Box (autenticado con X-Monitor-Token) y devuelve un Blob URL.
 * El consumidor debe llamar URL.revokeObjectURL(url) tras finalizar la reproducción.
 */
export async function fetchTtsBoxAudioBlob(ticketId, intento = 1, { signal, token = null } = {}) {
  const monitorToken = token || getMonitorBoxToken() || ''
  const url = `${BASE_API_URL}/monitores/tts/box/?ticket_id=${encodeURIComponent(ticketId)}&intento=${encodeURIComponent(intento)}`
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'omit',
    cache: 'no-store',
    signal,
    headers: {
      'X-Monitor-Token': monitorToken
    }
  })

  if (!response.ok) {
    const err = new Error(`Error TTS Box (${response.status})`)
    err.status = response.status
    throw err
  }

  const blob = await response.blob()
  return URL.createObjectURL(blob)
}

/**
 * Descarga una vista previa de voz TTS para Jefatura (staff autenticado) y devuelve un Blob URL.
 * El consumidor debe llamar URL.revokeObjectURL(url) tras finalizar la reproducción.
 */
export async function fetchTtsPreviewAudioBlob({ canal = 'admision', voz = '', velocidad = 1.0 } = {}) {
  const params = new URLSearchParams()
  if (canal) params.set('canal', canal)
  if (voz) params.set('voz', voz)
  if (velocidad !== undefined && velocidad !== null) params.set('velocidad', String(velocidad))

  const blob = await apiClient.download(`/monitores/tts/preview/?${params.toString()}`)
  return URL.createObjectURL(blob)
}

/**
 * Obtiene la configuración de monitores para Jefatura/Admin.
 */
export async function fetchMonitorAdminConfigApi() {
  return apiClient.get('/monitores/admin/config/')
}

/**
 * Actualiza la configuración visual, de voces o clave del Monitor de Box (Jefatura/Admin).
 */
export async function updateMonitorAdminConfigApi(payload) {
  return apiClient.patch('/monitores/admin/config/', payload)
}

/**
 * Restituye / desbloquea el Monitor de Box tras bloqueo por intentos fallidos (Jefatura/Admin).
 */
export async function restituirMonitorBoxApi() {
  return apiClient.post('/monitores/admin/restituir-box/')
}

const monitorService = {
  MONITOR_BOX_TOKEN_KEY,
  getMonitorBoxToken,
  setMonitorBoxToken,
  clearMonitorBoxToken,
  normalizeTurnInput,
  createMonitorWebSocket,
  fetchPublicMonitorSnapshotApi,
  fetchMiTurnoApi,
  subscribePushApi,
  unsubscribePushApi,
  fetchMonitorBoxAccessStatusApi,
  unlockMonitorBoxApi,
  fetchMonitorBoxSnapshotApi,
  getTtsAdmisionUrl,
  fetchTtsBoxAudioBlob,
  fetchTtsPreviewAudioBlob,
  fetchMonitorAdminConfigApi,
  updateMonitorAdminConfigApi,
  restituirMonitorBoxApi
}

export default monitorService
