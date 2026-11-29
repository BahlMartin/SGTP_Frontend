import { useEffect, useRef, useState, useCallback } from 'react'
import ENVIRONMENT from '../config/enviroment.config'
import apiClient from '../services/apiClient'

const WS_HEARTBEAT_INTERVAL_MS = 25000
const RECONNECT_DELAYS_MS = [3000, 6000, 12000, 25000]
const HTTP_KEEPALIVE_INTERVAL_MS = 10 * 60 * 1000
const ACTIVITY_WINDOW_MS = 15 * 60 * 1000
const WAKEUP_PING_COOLDOWN_MS = 30000

const WINDOW_ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll']

let keepAliveSubscribers = 0
let keepAliveIntervalId = null
let lastOperatorActivityAt = Date.now()
let lastActivityRecordAt = 0
let lastHttpPingAt = 0
let activityListenersAttached = false

function handleOperatorActivity() {
  const now = Date.now()
  if (now - lastActivityRecordAt < 10000) return
  lastActivityRecordAt = now
  lastOperatorActivityAt = now
}

function sendHttpKeepAlivePing(force = false) {
  if (!ENVIRONMENT.URL_API || typeof fetch === 'undefined') return
  const now = Date.now()
  if (!force) {
    const isVisible = typeof document !== 'undefined' && document.visibilityState === 'visible'
    const hasRecentActivity = now - lastOperatorActivityAt <= ACTIVITY_WINDOW_MS
    if (!isVisible && !hasRecentActivity) return
  }

  lastHttpPingAt = now
  const baseUrl = ENVIRONMENT.URL_API.replace(/\/+$/, '')
  fetch(`${baseUrl}/auth/ping/`, {
    method: 'GET',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store'
  }).catch(() => {})
}

function triggerWakeUpHttpPing() {
  const now = Date.now()
  if (now - lastHttpPingAt < WAKEUP_PING_COOLDOWN_MS) return
  sendHttpKeepAlivePing(true)
}

function registerKeepAliveSubscriber() {
  keepAliveSubscribers += 1

  if (!activityListenersAttached && typeof window !== 'undefined') {
    WINDOW_ACTIVITY_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, handleOperatorActivity, { passive: true })
    })
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleOperatorActivity)
    }
    activityListenersAttached = true
  }

  if (!keepAliveIntervalId && typeof window !== 'undefined') {
    keepAliveIntervalId = window.setInterval(() => {
      sendHttpKeepAlivePing(false)
    }, HTTP_KEEPALIVE_INTERVAL_MS)
  }
}

function unregisterKeepAliveSubscriber() {
  keepAliveSubscribers = Math.max(0, keepAliveSubscribers - 1)
  if (keepAliveSubscribers > 0) return

  if (keepAliveIntervalId && typeof window !== 'undefined') {
    window.clearInterval(keepAliveIntervalId)
    keepAliveIntervalId = null
  }

  if (activityListenersAttached && typeof window !== 'undefined') {
    WINDOW_ACTIVITY_EVENTS.forEach((eventName) => {
      window.removeEventListener(eventName, handleOperatorActivity)
    })
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleOperatorActivity)
    }
    activityListenersAttached = false
  }
}

/**
 * Normaliza la URL de conexión WebSocket para garantizar la estructura `/ws/<endpoint>`.
 * La URL permanece 100% limpia sin tokens sensibles en la query string.
 *
 * @param {string} endpointPath - Ruta como 'tickets', 'ws/tickets', '/ws/tickets', etc.
 * @returns {string} URL completa y sanitizada lista para conectar
 */
export function buildWebSocketUrl(endpointPath = '') {
  if (!ENVIRONMENT.URL_WS) return ''

  // Limpiar barras finales de la base (ej. wss://dominio.com/ws)
  const cleanBase = ENVIRONMENT.URL_WS.replace(/\/+$/, '')

  // Limpiar barras y prefijo 'ws/' si el usuario lo incluyó en el endpoint
  let cleanSubPath = (endpointPath || '').trim().replace(/^\/+|\/+$/g, '')
  if (cleanSubPath.startsWith('ws/')) {
    cleanSubPath = cleanSubPath.slice(3).replace(/^\/+/, '')
  } else if (cleanSubPath === 'ws') {
    cleanSubPath = ''
  }

  if (cleanBase.endsWith('/ws')) {
    return cleanSubPath ? `${cleanBase}/${cleanSubPath}` : cleanBase
  }
  return cleanSubPath ? `${cleanBase}/ws/${cleanSubPath}` : `${cleanBase}/ws`
}

/**
 * Hook reutilizable para conexiones WebSocket con reconexión automática y autenticación In-Band.
 *
 * @param {string} endpointPath - Ruta del endpoint (ej: 'tickets', 'boxes', 'queue', 'reportes', 'monitor-operativo')
 * @param {object} options - Opciones opcionales { onMessage, autoReconnect: true }
 */
export const useWebSocket = (endpointPath = '', options = {}) => {
  const [isConnected, setIsConnected] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [lastMessage, setLastMessage] = useState(null)
  const socketRef = useRef(null)
  const reconnectTimeoutRef = useRef(null)
  const heartbeatIntervalRef = useRef(null)
  const reconnectAttemptRef = useRef(0)
  const connectionAttemptIdRef = useRef(0)
  const stoppedOnForbiddenRef = useRef(false)
  const isMountedRef = useRef(true)
  const connectRef = useRef(null)
  const onMessageCallbackRef = useRef(options.onMessage)
  const enabled = options.enabled !== false

  useEffect(() => {
    onMessageCallbackRef.current = options.onMessage
  }, [options.onMessage])

  const clearHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current)
      heartbeatIntervalRef.current = null
    }
  }, [])

  const scheduleReconnect = useCallback(({ wakeUpPing = true } = {}) => {
    if (!isMountedRef.current || stoppedOnForbiddenRef.current || options.autoReconnect === false) {
      return
    }
    if (wakeUpPing) {
      triggerWakeUpHttpPing()
    }
    const attempt = reconnectAttemptRef.current
    const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]
    reconnectAttemptRef.current = attempt + 1

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
    }
    reconnectTimeoutRef.current = setTimeout(() => {
      if (isMountedRef.current && !stoppedOnForbiddenRef.current) {
        connectRef.current?.()
      }
    }, delay)
  }, [options.autoReconnect])

  const connect = useCallback(async () => {
    if (!isMountedRef.current || !enabled || stoppedOnForbiddenRef.current) return

    if (!ENVIRONMENT.URL_WS) {
      console.warn('VITE_WS_URL no está configurada. La conexión WebSocket está deshabilitada.')
      return
    }

    const fullUrl = buildWebSocketUrl(endpointPath)
    if (!fullUrl) return

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current)
      reconnectTimeoutRef.current = null
    }

    const attemptId = ++connectionAttemptIdRef.current

    let ticket = null
    try {
      const ticketRes = await apiClient.post('/auth/ws-ticket/')
      ticket = ticketRes?.ticket || null
    } catch (err) {
      if (!isMountedRef.current || attemptId !== connectionAttemptIdRef.current) return
      if (err?.status === 401 || err?.status === 403) {
        stoppedOnForbiddenRef.current = true
        setIsConnected(false)
        setIsAuthenticated(false)
        return
      }
      scheduleReconnect()
      return
    }

    if (!isMountedRef.current || attemptId !== connectionAttemptIdRef.current) return
    if (!ticket) {
      scheduleReconnect({ wakeUpPing: false })
      return
    }

    const ws = new WebSocket(fullUrl)
    socketRef.current = ws

    ws.onopen = () => {
      if (!isMountedRef.current || socketRef.current !== ws) return

      setIsConnected(true)

      // Autenticación por ticket efímero de un solo uso (In-Band Auth)
      ws.send(JSON.stringify({
        type: 'AUTH',
        ticket
      }))

      clearHeartbeat()
      heartbeatIntervalRef.current = setInterval(() => {
        if (socketRef.current === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'ping',
            timestamp: Date.now()
          }))
        }
      }, WS_HEARTBEAT_INTERVAL_MS)
    }

    ws.onmessage = (event) => {
      if (!isMountedRef.current || socketRef.current !== ws) return

      let parsedData = event.data
      try {
        parsedData = JSON.parse(event.data)
      } catch {
        // Se mantiene como texto plano si no es JSON válido
      }

      // Mensajes de control interno del protocolo
      if (parsedData?.type === 'AUTH_SUCCESS') {
        reconnectAttemptRef.current = 0
        setIsAuthenticated(true)
        return
      }

      if (parsedData?.type === 'AUTH_ERROR') {
        setIsAuthenticated(false)
        console.warn('Autenticación WebSocket rechazada:', parsedData.detail)
        return
      }

      if (parsedData?.type === 'pong') {
        return
      }

      // Normalización bidireccional de conveniencia: asegurar que event y action existan siempre
      if (parsedData && typeof parsedData === 'object') {
        const eventName = parsedData.event || parsedData.action
        if (!parsedData.event && eventName) parsedData.event = eventName
        if (!parsedData.action && eventName) parsedData.action = eventName
      }

      setLastMessage(parsedData)
      if (onMessageCallbackRef.current) {
        onMessageCallbackRef.current(parsedData)
      }
    }

    ws.onclose = (event) => {
      clearHeartbeat()
      if (!isMountedRef.current || socketRef.current !== ws) return

      setIsConnected(false)
      setIsAuthenticated(false)

      // Si el servidor cerró expresamente por permisos (4003 Forbidden), no reintentar en bucle
      if (event.code === 4003) {
        stoppedOnForbiddenRef.current = true
        console.warn('WebSocket cerrado por falta de permisos (4003 Forbidden). No se reintentará automáticamente.')
        return
      }

      // Código 4001 (ticket expirado/inválido) y cierres transitorios: reconectar con backoff obteniendo nuevo ticket
      scheduleReconnect({ wakeUpPing: event.code !== 4001 })
    }

    ws.onerror = () => {
      if (!isMountedRef.current || socketRef.current !== ws) return
      clearHeartbeat()
      if (reconnectAttemptRef.current === 0) {
        console.warn(`Conexión WebSocket (${endpointPath || 'ws'}) interrumpida. Reintentando con backoff exponencial...`)
      }
      ws.close()
    }
  }, [endpointPath, enabled, clearHeartbeat, scheduleReconnect])

  useEffect(() => {
    connectRef.current = connect
  }, [connect])

  useEffect(() => {
    isMountedRef.current = true
    stoppedOnForbiddenRef.current = false
    if (!enabled) {
      return undefined
    }
    registerKeepAliveSubscriber()
    connect()
    return () => {
      isMountedRef.current = false
      connectionAttemptIdRef.current += 1
      clearHeartbeat()
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
        reconnectTimeoutRef.current = null
      }
      if (socketRef.current) {
        const currentSocket = socketRef.current
        socketRef.current = null
        currentSocket.close()
      }
      unregisterKeepAliveSubscriber()
    }
  }, [connect, clearHeartbeat, enabled])

  const sendMessage = useCallback((payload) => {
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      const data = typeof payload === 'string' ? payload : JSON.stringify(payload)
      socketRef.current.send(data)
    } else {
      console.warn('No se puede enviar mensaje: WebSocket no conectado.')
    }
  }, [])

  return {
    isConnected,
    isAuthenticated,
    lastMessage,
    sendMessage,
    socket: socketRef.current
  }
}

export default useWebSocket
