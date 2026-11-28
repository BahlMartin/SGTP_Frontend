import { useState, useEffect, useCallback } from 'react'

const ARGENTINA_TZ = 'America/Argentina/Buenos_Aires'

const CATEGORY_LABELS = {
  ext: 'Extracción',
  g: 'Guardia / Urgencia',
  med: 'Médicos',
  csl: 'Consulta'
}

export function getTurnCategoryLabel(numeroLlamado, explicitLabel = '') {
  if (explicitLabel) return explicitLabel
  const match = String(numeroLlamado || '').trim().match(/^(ext|g|med|csl)/i)
  if (!match) return ''
  return CATEGORY_LABELS[match[1].toLowerCase()] || ''
}

export function formatRecallBadge(intentos) {
  const count = Number(intentos) || 0
  if (count >= 3) {
    return {
      text: '3° llamado · Último aviso',
      variant: 'urgent'
    }
  }
  if (count === 2) {
    return {
      text: '2° llamado',
      variant: 'warn'
    }
  }
  if (count === 1) {
    return {
      text: '1° llamado',
      variant: 'normal'
    }
  }
  return null
}

function normalizeStatusRaw(estado) {
  return String(estado || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
}

export function getMonitorStatusMeta(estado, canal = 'admision') {
  const norm = normalizeStatusRaw(estado)
  if (norm === 'cancelado' || norm === 'ausente') {
    return { key: 'cancelled', label: 'CANCELADO', isCancelled: true, isCalling: false }
  }
  if (norm === 'finalizado' || norm === 'atendido') {
    return {
      key: 'finished',
      label: canal === 'box' ? 'Finalizado' : 'Atendido',
      isCancelled: false,
      isCalling: false
    }
  }
  if (norm === 'en atencion' || norm === 'llamando') {
    return {
      key: 'calling',
      label: canal === 'box' ? 'En Box' : 'En Admisión',
      isCancelled: false,
      isCalling: true
    }
  }
  return {
    key: 'neutral',
    label: estado || 'Llamado',
    isCancelled: false,
    isCalling: false
  }
}

export function normalizeMonitorCallItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const nested = raw.turno || raw.ticket || raw.data || {}
  const src = typeof nested === 'object' && nested !== null && !Array.isArray(nested)
    ? { ...nested, ...raw }
    : raw

  const numeroLlamado = src.numero_llamado || src.num_llamado || src.num_totem || src.turno_numero || ''
  const id = src.ticket_id || src.turno_id || src.id || numeroLlamado
  if (!id && !numeroLlamado) return null

  return {
    id: String(id),
    ticket_id: src.ticket_id ? String(src.ticket_id) : (src.id ? String(src.id) : ''),
    turno_id: src.turno_id ? String(src.turno_id) : (src.id ? String(src.id) : ''),
    numero_llamado: String(numeroLlamado),
    categoria_label: getTurnCategoryLabel(numeroLlamado, src.categoria_label || src.clasificacion_triage),
    estado: src.estado || 'En Atencion',
    intentos_llamado: Number(src.intentos_llamado ?? src.intento ?? 1) || 1,
    ultimo_llamado_at: src.ultimo_llamado_at || src.updated_at || new Date().toISOString(),
    box_numero: src.box_numero ?? src.box ?? null,
    paciente_display: src.paciente_display || src.paciente_nombre || '',
    canal: src.canal || (src.box_numero != null ? 'box' : 'admision')
  }
}

export function mergeMonitorHistory(existing = [], incomingRaw, limit = 8) {
  const incoming = normalizeMonitorCallItem(incomingRaw)
  if (!incoming) return existing.slice(0, limit)

  const matchIndex = existing.findIndex((item) => (
    (incoming.id && item.id === incoming.id) ||
    (incoming.ticket_id && item.ticket_id && item.ticket_id === incoming.ticket_id) ||
    (incoming.turno_id && item.turno_id && item.turno_id === incoming.turno_id)
  ))

  let updatedList
  if (matchIndex >= 0) {
    const prev = existing[matchIndex]
    const merged = {
      ...prev,
      ...incoming,
      box_numero: incoming.box_numero ?? prev.box_numero,
      paciente_display: incoming.paciente_display || prev.paciente_display,
      categoria_label: incoming.categoria_label || prev.categoria_label,
      ultimo_llamado_at: incoming.ultimo_llamado_at || prev.ultimo_llamado_at
    }
    updatedList = [merged, ...existing.filter((_, idx) => idx !== matchIndex)]
  } else {
    updatedList = [incoming, ...existing]
  }

  return updatedList
    .sort((a, b) => {
      const ta = new Date(a.ultimo_llamado_at || 0).getTime()
      const tb = new Date(b.ultimo_llamado_at || 0).getTime()
      return tb - ta
    })
    .slice(0, limit)
}

export function useMonitorClock() {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const timeLabel = new Intl.DateTimeFormat('es-AR', {
    timeZone: ARGENTINA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(now)

  const dateLabel = new Intl.DateTimeFormat('es-AR', {
    timeZone: ARGENTINA_TZ,
    weekday: 'long',
    day: '2-digit',
    month: 'long'
  }).format(now)

  return { timeLabel, dateLabel }
}

export function useFullscreenToggle(targetRef) {
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const handleChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleChange)
    return () => document.removeEventListener('fullscreenchange', handleChange)
  }, [])

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        const el = targetRef?.current || document.documentElement
        if (el.requestFullscreen) {
          await el.requestFullscreen()
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen()
      }
    } catch {
      // Ignore fullscreen rejection on restricted TV browsers
    }
  }, [targetRef])

  return { isFullscreen, toggleFullscreen }
}
