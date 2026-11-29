const INTER_ANNOUNCEMENT_GAP_MS = 500
const TTS_FETCH_TIMEOUT_MS = 4500

let sharedAudioContext = null

function getOrCreateAudioContext() {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return null
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx()
  }
  return sharedAudioContext
}

async function ensureAudioContextRunning(ctx) {
  if (!ctx) return false
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      return false
    }
  }
  return ctx.state === 'running'
}

/**
 * Convierte un código de turno ('Ext-01') en texto natural para síntesis de voz en español.
 */
export function formatSpokenTurn(turno) {
  const clean = String(turno || '').trim()
  if (!clean) return ''
  const match = clean.match(/^(ext|g|med|csl)[\s\-_]*0*(\d+)$/i)
  if (!match) return clean

  const prefixMap = {
    ext: 'Extracción',
    g: 'Guardia',
    med: 'Médicos',
    csl: 'Consulta'
  }
  const label = prefixMap[match[1].toLowerCase()] || match[1]
  const num = Number(match[2])
  return `${label} ${Number.isFinite(num) ? num : match[2]}`
}

/**
 * Construye el texto hablado de fallback para window.speechSynthesis.
 */
export function buildMonitorAnnouncementText({
  canal = 'admision',
  turno = '',
  intento = 1,
  pacienteDisplay = '',
  boxNumero = null
} = {}) {
  const attempt = Number(intento) || 1
  const prefix = attempt >= 3
    ? 'Último llamado. '
    : attempt === 2
      ? 'Segundo llamado. '
      : ''

  const spokenTurn = formatSpokenTurn(turno)

  if (canal === 'box') {
    const parts = []
    if (pacienteDisplay) parts.push(pacienteDisplay)
    if (spokenTurn) parts.push(`turno ${spokenTurn}`)
    if (boxNumero !== null && boxNumero !== undefined && boxNumero !== '') {
      parts.push(`pasar al box ${boxNumero}`)
    }
    return `${prefix}${parts.join(', ')}`
  }

  return `${prefix}Turno ${spokenTurn}, acercarse a admisión`
}

/**
 * Reproduce un chime sintetizado vía Web Audio API:
 * - 'admision': 2 notas nítidas E5 -> A5
 * - 'box': 3 notas cálidas C4 -> E4 -> G4
 */
export async function playMonitorChime(canal = 'admision', volume = 0.85) {
  const safeVol = Math.max(0, Math.min(1, Number(volume) || 0))
  if (safeVol <= 0) return

  const ctx = getOrCreateAudioContext()
  const running = await ensureAudioContextRunning(ctx)
  if (!running || !ctx) return

  const notes = canal === 'box'
    ? [
        { freq: 261.63, start: 0, duration: 0.24, type: 'triangle' },    // C4
        { freq: 329.63, start: 0.16, duration: 0.26, type: 'triangle' }, // E4
        { freq: 392.0, start: 0.34, duration: 0.42, type: 'sine' }       // G4
      ]
    : [
        { freq: 659.25, start: 0, duration: 0.2, type: 'sine' },         // E5
        { freq: 880.0, start: 0.18, duration: 0.38, type: 'sine' }       // A5
      ]

  const now = ctx.currentTime + 0.02
  const peakGain = safeVol * (canal === 'box' ? 0.34 : 0.3)

  let totalDuration = 0
  notes.forEach(({ freq, start, duration, type }) => {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()

    osc.type = type
    osc.frequency.setValueAtTime(freq, now + start)

    gain.gain.setValueAtTime(0.0001, now + start)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), now + start + 0.025)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration)

    osc.connect(gain)
    gain.connect(ctx.destination)

    osc.start(now + start)
    osc.stop(now + start + duration + 0.03)

    totalDuration = Math.max(totalDuration, start + duration)
  })

  await new Promise((resolve) => setTimeout(resolve, Math.round((totalDuration + 0.08) * 1000)))
}

function playAudioElement(url, volume, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    if (typeof Audio === 'undefined') {
      reject(new Error('Audio API no disponible'))
      return
    }

    const audio = new Audio(url)
    audio.volume = Math.max(0, Math.min(1, Number(volume) || 0))

    let settled = false
    let safetyTimer = null

    const cleanup = () => {
      if (safetyTimer) {
        clearTimeout(safetyTimer)
        safetyTimer = null
      }
      audio.onended = null
      audio.onerror = null
    }

    const finishOk = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }

    const finishErr = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try {
        audio.pause()
      } catch {
        // Ignore
      }
      reject(err instanceof Error ? err : new Error('Error reproduciendo audio TTS'))
    }

    audio.onended = finishOk
    audio.onerror = () => finishErr(new Error('Fallo al decodificar o cargar audio TTS'))

    safetyTimer = setTimeout(() => {
      finishErr(new Error('Timeout reproduciendo audio TTS'))
    }, timeoutMs)

    const playPromise = audio.play()
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(finishErr)
    }
  })
}

async function fetchUrlWithTimeout(url, timeoutMs = TTS_FETCH_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} al obtener TTS`)
    }
    const blob = await response.blob()
    return URL.createObjectURL(blob)
  } finally {
    clearTimeout(timer)
  }
}

function pickSpanishVoice(voices = [], canal = 'admision') {
  if (!voices.length) return null
  const esVoices = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith('es'))
  if (!esVoices.length) return null

  const arVoices = esVoices.filter((v) => String(v.lang || '').toLowerCase().includes('ar'))
  const pool = arVoices.length ? arVoices : esVoices

  if (canal === 'box') {
    const male = pool.find((v) => /tomas|tomás|jorge|alvaro|álvaro|pablo|male|hombre/i.test(v.name))
    if (male) return male
    return pool.length > 1 ? pool[1] : pool[0]
  }

  const female = pool.find((v) => /elena|dalia|elvira|sabina|helena|female|mujer/i.test(v.name))
  return female || pool[0]
}

function speakFallback(text, { canal = 'admision', volume = 0.85 } = {}) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) {
      resolve()
      return
    }

    try {
      const synth = window.speechSynthesis
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'es-AR'
      utterance.volume = Math.max(0, Math.min(1, Number(volume) || 0))
      utterance.pitch = canal === 'box' ? 0.92 : 1.06
      utterance.rate = canal === 'box' ? 0.95 : 1.0

      const voices = synth.getVoices ? synth.getVoices() : []
      const chosen = pickSpanishVoice(voices, canal)
      if (chosen) {
        utterance.voice = chosen
        utterance.lang = chosen.lang
      }

      let done = false
      const safetyTimer = setTimeout(() => {
        if (!done) {
          done = true
          resolve()
        }
      }, 10000)

      const finish = () => {
        if (done) return
        done = true
        clearTimeout(safetyTimer)
        resolve()
      }

      utterance.onend = finish
      utterance.onerror = finish

      synth.speak(utterance)
    } catch {
      resolve()
    }
  })
}

/**
 * Cola secuencial de anuncios sonoros para monitores de sala (TV / Smart TV).
 * Desbloquea AudioContext en click/Enter/Space, reproduce chime + MP3 con timeout de 4.5s
 * y realiza fallback automático a speechSynthesis en español.
 */
export class MonitorAudioQueue {
  constructor({
    canal = 'admision',
    volume = 0.85,
    muted = false,
    onUnlockChange = null
  } = {}) {
    this.canal = canal
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0.85))
    this.muted = Boolean(muted)
    this.onUnlockChange = onUnlockChange

    this.queue = []
    this.isProcessing = false
    this.isDestroyed = false
    this.isUnlocked = false

    this._handleUserGesture = this._handleUserGesture.bind(this)
    this._attachUnlockListeners()
  }

  _attachUnlockListeners() {
    if (typeof window === 'undefined') return
    window.addEventListener('pointerdown', this._handleUserGesture, { passive: true })
    window.addEventListener('click', this._handleUserGesture, { passive: true })
    window.addEventListener('keydown', this._handleUserGesture)
  }

  _detachUnlockListeners() {
    if (typeof window === 'undefined') return
    window.removeEventListener('pointerdown', this._handleUserGesture)
    window.removeEventListener('click', this._handleUserGesture)
    window.removeEventListener('keydown', this._handleUserGesture)
  }

  _handleUserGesture(event) {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ' && event.code !== 'Space') {
      return
    }
    this.unlock()
  }

  async unlock() {
    if (this.isDestroyed) return false
    const ctx = getOrCreateAudioContext()
    const running = await ensureAudioContextRunning(ctx)
    if (running && !this.isUnlocked) {
      this.isUnlocked = true
      this._detachUnlockListeners()
      this.onUnlockChange?.(true)
    } else if (!ctx && !this.isUnlocked) {
      this.isUnlocked = true
      this._detachUnlockListeners()
      this.onUnlockChange?.(true)
    }
    return this.isUnlocked
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, Number(volume) || 0))
  }

  setMuted(muted) {
    this.muted = Boolean(muted)
    if (this.muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore
      }
    }
  }

  enqueue(item) {
    if (this.isDestroyed || !item) return
    this.queue.push(item)
    if (!this.isProcessing) {
      this._processQueue()
    }
  }

  clear() {
    this.queue = []
  }

  async _processQueue() {
    if (this.isProcessing || this.isDestroyed) return
    this.isProcessing = true

    while (this.queue.length > 0 && !this.isDestroyed) {
      const item = this.queue.shift()
      await this._playItem(item)

      if (this.queue.length > 0 && !this.isDestroyed) {
        await new Promise((resolve) => setTimeout(resolve, INTER_ANNOUNCEMENT_GAP_MS))
      }
    }

    this.isProcessing = false
  }

  async _playItem(item) {
    if (this.muted || this.volume <= 0 || this.isDestroyed) {
      return
    }

    const itemCanal = item.canal || this.canal
    item.onStart?.(item)

    let blobUrlToRevoke = null
    try {
      await playMonitorChime(itemCanal, this.volume)
      if (this.muted || this.isDestroyed) return

      let playableUrl = null
      if (typeof item.fetchAudioBlob === 'function') {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), TTS_FETCH_TIMEOUT_MS)
        try {
          playableUrl = await item.fetchAudioBlob(controller.signal)
          blobUrlToRevoke = playableUrl
        } finally {
          clearTimeout(timer)
        }
      } else if (item.audioUrl) {
        playableUrl = await fetchUrlWithTimeout(item.audioUrl, TTS_FETCH_TIMEOUT_MS)
        blobUrlToRevoke = playableUrl
      }

      if (playableUrl && !this.muted && !this.isDestroyed) {
        await playAudioElement(playableUrl, this.volume)
      } else {
        throw new Error('Sin URL de audio TTS')
      }
    } catch {
      if (!this.muted && !this.isDestroyed) {
        const fallbackText = item.text || buildMonitorAnnouncementText({
          canal: itemCanal,
          turno: item.turno,
          intento: item.intento,
          pacienteDisplay: item.pacienteDisplay,
          boxNumero: item.boxNumero
        })
        await speakFallback(fallbackText, { canal: itemCanal, volume: this.volume })
      }
    } finally {
      if (blobUrlToRevoke && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(blobUrlToRevoke)
        } catch {
          // Ignore
        }
      }
      item.onEnd?.(item)
    }
  }

  destroy() {
    this.isDestroyed = true
    this.queue = []
    this._detachUnlockListeners()
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore
      }
    }
  }
}

export default MonitorAudioQueue
