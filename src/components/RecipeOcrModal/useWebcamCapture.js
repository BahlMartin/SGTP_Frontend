import { useCallback, useEffect, useRef, useState } from 'react'

function isWebcamEnvironmentSupported() {
  if (typeof navigator === 'undefined') return false
  if (typeof window !== 'undefined' && window.isSecureContext === false) return false
  const mediaDevices = navigator.mediaDevices
  return Boolean(
    mediaDevices &&
      typeof mediaDevices.getUserMedia === 'function' &&
      typeof mediaDevices.enumerateDevices === 'function'
  )
}

function stopStreamTracks(mediaStream) {
  if (!mediaStream || typeof mediaStream.getTracks !== 'function') return
  for (const track of mediaStream.getTracks()) {
    try {
      track.stop()
    } catch {
      // Ignorar errores si la pista ya estaba detenida
    }
  }
}

/**
 * Traduce errores estándar de MediaDevices / getUserMedia a mensajes claros en español.
 *
 * @param {unknown} err
 * @returns {{ code: string, message: string }}
 */
export function mapWebcamError(err) {
  const name = err && typeof err === 'object' && typeof err.name === 'string' ? err.name : ''

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: 'PERMISSION_DENIED',
        message:
          'Permiso de cámara denegado. Habilitá el acceso a la cámara en tu navegador o seleccioná una imagen desde tu dispositivo.'
      }
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: 'CAMERA_IN_USE',
        message:
          'No se pudo acceder a la cámara porque está siendo utilizada por otra aplicación o falló al iniciarse.'
      }
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'CAMERA_NOT_FOUND',
        message: 'No se encontró ninguna cámara disponible en este dispositivo.'
      }
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: 'OVERCONSTRAINED',
        message: 'La cámara seleccionada no es compatible con la resolución solicitada.'
      }
    case 'SecurityError':
      return {
        code: 'SECURITY_ERROR',
        message:
          'El navegador bloqueó el acceso a la cámara porque la página no se encuentra en un contexto seguro (HTTPS).'
      }
    default:
      return {
        code: name || 'UNKNOWN_ERROR',
        message:
          'No se pudo iniciar la cámara. Verificá los permisos o seleccioná una imagen desde tu dispositivo.'
      }
  }
}

/**
 * Hook para gestionar detección de cámaras, permisos, stream activo,
 * cambio de dispositivo y limpieza segura de MediaStreamTrack.
 */
export function useWebcamCapture() {
  const [cameraAvailability, setCameraAvailability] = useState(() =>
    isWebcamEnvironmentSupported() ? 'checking' : 'unsupported'
  )
  const [videoDevices, setVideoDevices] = useState([])
  const [selectedDeviceId, setSelectedDeviceId] = useState('')
  const [cameraStatus, setCameraStatus] = useState('idle')
  const [cameraError, setCameraError] = useState(null)
  const [stream, setStream] = useState(null)

  const streamRef = useRef(null)
  const requestIdRef = useRef(0)
  const mountedRef = useRef(true)
  const selectedDeviceIdRef = useRef('')

  const refreshDevices = useCallback(async () => {
    if (!isWebcamEnvironmentSupported()) {
      if (mountedRef.current) {
        setCameraAvailability('unsupported')
        setVideoDevices([])
        selectedDeviceIdRef.current = ''
        setSelectedDeviceId('')
      }
      return []
    }

    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices()
      const cameras = allDevices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Cámara ${idx + 1}`
        }))

      if (!mountedRef.current) {
        return cameras
      }

      setVideoDevices(cameras)
      setCameraAvailability(cameras.length > 0 ? 'available' : 'unavailable')
      setSelectedDeviceId((prev) => {
        if (cameras.length === 0) {
          selectedDeviceIdRef.current = ''
          return ''
        }
        const current = prev || selectedDeviceIdRef.current
        const isStillValid = Boolean(current && cameras.some((cam) => cam.deviceId === current))
        const nextId = isStillValid ? current : cameras[0].deviceId
        selectedDeviceIdRef.current = nextId
        return nextId
      })

      return cameras
    } catch (err) {
      if (!mountedRef.current) {
        return []
      }
      setVideoDevices([])
      setCameraAvailability(err?.name === 'SecurityError' ? 'unsupported' : 'unavailable')
      return []
    }
  }, [])

  const stopCamera = useCallback(() => {
    requestIdRef.current += 1
    stopStreamTracks(streamRef.current)
    streamRef.current = null

    if (mountedRef.current) {
      setStream(null)
      setCameraStatus('idle')
      setCameraError(null)
    }
  }, [])

  const startCamera = useCallback(
    async (deviceIdOverride) => {
      requestIdRef.current += 1
      const requestId = requestIdRef.current

      stopStreamTracks(streamRef.current)
      streamRef.current = null

      if (!mountedRef.current) {
        return null
      }

      setStream(null)

      if (!isWebcamEnvironmentSupported()) {
        setCameraAvailability('unsupported')
        setCameraError(
          typeof window !== 'undefined' && window.isSecureContext === false
            ? mapWebcamError({ name: 'SecurityError' })
            : {
                code: 'UNSUPPORTED',
                message: 'Este navegador no admite la captura directa desde cámara.'
              }
        )
        setCameraStatus('error')
        return null
      }

      setCameraStatus('starting')
      setCameraError(null)

      const targetId =
        typeof deviceIdOverride === 'string' ? deviceIdOverride : selectedDeviceIdRef.current

      const primaryConstraints = {
        audio: false,
        video: {
          ...(targetId
            ? { deviceId: { exact: targetId } }
            : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      }

      try {
        let mediaStream
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia(primaryConstraints)
        } catch (err) {
          const isOverconstrained =
            err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError'
          if (!isOverconstrained) {
            throw err
          }
          if (!mountedRef.current || requestId !== requestIdRef.current) {
            return null
          }
          mediaStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
        }

        if (!mountedRef.current || requestId !== requestIdRef.current) {
          stopStreamTracks(mediaStream)
          return null
        }

        streamRef.current = mediaStream
        setStream(mediaStream)
        setCameraStatus('active')
        setCameraAvailability('available')

        const videoTrack = mediaStream.getVideoTracks?.()[0]
        const activeDeviceId = videoTrack?.getSettings?.()?.deviceId
        if (activeDeviceId) {
          selectedDeviceIdRef.current = activeDeviceId
          setSelectedDeviceId(activeDeviceId)
        }

        await refreshDevices()
        return mediaStream
      } catch (err) {
        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return null
        }

        if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          setCameraAvailability('unavailable')
        }
        setCameraError(mapWebcamError(err))
        setCameraStatus('error')
        return null
      }
    },
    [refreshDevices]
  )

  const switchCamera = useCallback(
    (nextDeviceId) => {
      const normalizedId = typeof nextDeviceId === 'string' ? nextDeviceId : ''
      selectedDeviceIdRef.current = normalizedId
      setSelectedDeviceId(normalizedId)
      return startCamera(normalizedId)
    },
    [startCamera]
  )

  useEffect(() => {
    mountedRef.current = true

    if (!isWebcamEnvironmentSupported()) {
      return () => {
        mountedRef.current = false
        requestIdRef.current += 1
        stopStreamTracks(streamRef.current)
        streamRef.current = null
      }
    }

    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        refreshDevices()
      }
    })

    const mediaDevices = navigator.mediaDevices
    const handleDeviceChange = () => {
      refreshDevices()
    }

    mediaDevices.addEventListener?.('devicechange', handleDeviceChange)

    return () => {
      cancelled = true
      mountedRef.current = false
      requestIdRef.current += 1
      mediaDevices.removeEventListener?.('devicechange', handleDeviceChange)
      stopStreamTracks(streamRef.current)
      streamRef.current = null
    }
  }, [refreshDevices])

  return {
    cameraAvailability,
    videoDevices,
    selectedDeviceId,
    cameraStatus,
    cameraError,
    stream,
    refreshDevices,
    startCamera,
    stopCamera,
    switchCamera
  }
}
