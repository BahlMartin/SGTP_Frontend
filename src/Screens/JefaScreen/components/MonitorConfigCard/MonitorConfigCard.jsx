import React, { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  Monitor,
  Volume2,
  Save,
  Check,
  RefreshCw,
  AlertTriangle,
  ExternalLink,
  ShieldAlert,
  Printer,
  Download,
  QrCode,
  Tv
} from 'lucide-react'
import {
  fetchMonitorAdminConfigApi,
  updateMonitorAdminConfigApi,
  fetchTtsPreviewAudioBlob
} from '../../../../services/monitorService'
import './MonitorConfigCard.css'

const NAME_FORMAT_OPTIONS = [
  {
    value: 'nombre_apellido',
    label: 'Nombre y Apellido',
    example: 'Ej: María González'
  },
  {
    value: 'nombre_inicial',
    label: 'Nombre + Inicial',
    example: 'Ej: María G.'
  },
  {
    value: 'solo_nombre',
    label: 'Solo Nombre',
    example: 'Ej: María'
  }
]

const FALLBACK_VOICES = [
  { id: 'es-AR-ElenaNeural', label: 'Elena (Argentina · Femenina)' },
  { id: 'es-AR-TomasNeural', label: 'Tomás (Argentina · Masculina)' },
  { id: 'es-MX-DaliaNeural', label: 'Dalia (México · Femenina)' },
  { id: 'es-MX-JorgeNeural', label: 'Jorge (México · Masculina)' },
  { id: 'es-ES-ElviraNeural', label: 'Elvira (España · Femenina)' },
  { id: 'es-ES-AlvaroNeural', label: 'Álvaro (España · Masculina)' }
]

function normalizeVoiceOptions(rawVoices) {
  if (!Array.isArray(rawVoices) || rawVoices.length === 0) {
    return FALLBACK_VOICES
  }
  return rawVoices
    .map((voice) => {
      if (typeof voice === 'string') {
        const known = FALLBACK_VOICES.find((v) => v.id === voice)
        return { id: voice, label: known ? known.label : voice }
      }
      if (voice && typeof voice === 'object') {
        const id = voice.id || voice.value || voice.codigo || voice.name || ''
        const label = voice.label || voice.nombre || id
        if (!id) return null
        return { id, label }
      }
      return null
    })
    .filter(Boolean)
}

export default function MonitorConfigCard({
  onNotice = () => {},
  onOpenSecurityTab = () => {}
}) {
  const [savedConfig, setSavedConfig] = useState(null)
  const [draft, setDraft] = useState({
    formato_nombre_box: 'nombre_apellido',
    voz_admision: 'es-AR-ElenaNeural',
    voz_box: 'es-AR-TomasNeural',
    velocidad_voz: 1.0
  })
  const [voices, setVoices] = useState(FALLBACK_VOICES)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [previewingChannel, setPreviewingChannel] = useState(null)

  const qrWrapperRef = useRef(null)
  const previewAudioRef = useRef(null)
  const previewBlobUrlRef = useRef(null)
  const isMountedRef = useRef(true)

  const miTurnoUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/mi-turno` : '/mi-turno'

  const cleanupPreviewAudio = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current.src = ''
      previewAudioRef.current = null
    }
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current)
      previewBlobUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      cleanupPreviewAudio()
    }
  }, [cleanupPreviewAudio])

  const applyApiConfig = useCallback((data) => {
    const normalized = {
      formato_nombre_box: data?.formato_nombre_box || 'nombre_apellido',
      voz_admision: data?.voz_admision || 'es-AR-ElenaNeural',
      voz_box: data?.voz_box || 'es-AR-TomasNeural',
      velocidad_voz: Number(data?.velocidad_voz ?? 1.0)
    }
    setSavedConfig(normalized)
    setDraft(normalized)
    setVoices(normalizeVoiceOptions(data?.voces_disponibles))
  }, [])

  const loadConfig = useCallback(async () => {
    setLoading(true)
    setErrorMsg('')
    try {
      const data = await fetchMonitorAdminConfigApi()
      if (!isMountedRef.current) return
      applyApiConfig(data)
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al cargar configuración de monitores:', err)
      setErrorMsg(err?.message || 'No se pudo cargar la configuración de monitores.')
    } finally {
      if (isMountedRef.current) {
        setLoading(false)
      }
    }
  }, [applyApiConfig])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  const isDirty =
    savedConfig != null &&
    (draft.formato_nombre_box !== savedConfig.formato_nombre_box ||
      draft.voz_admision !== savedConfig.voz_admision ||
      draft.voz_box !== savedConfig.voz_box ||
      Number(draft.velocidad_voz) !== Number(savedConfig.velocidad_voz))

  const handleSaveConfig = async (event) => {
    event.preventDefault()
    if (saving || !isDirty) return

    setSaving(true)
    setErrorMsg('')
    try {
      const updated = await updateMonitorAdminConfigApi({
        formato_nombre_box: draft.formato_nombre_box,
        voz_admision: draft.voz_admision,
        voz_box: draft.voz_box,
        velocidad_voz: Number(draft.velocidad_voz)
      })
      if (!isMountedRef.current) return
      applyApiConfig(updated)
      setJustSaved(true)
      window.setTimeout(() => {
        if (isMountedRef.current) setJustSaved(false)
      }, 2500)
      onNotice('Configuración visual y de voces de monitores actualizada.')
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al guardar configuración de monitores:', err)
      setErrorMsg(err?.message || 'No se pudo guardar la configuración de monitores.')
    } finally {
      if (isMountedRef.current) {
        setSaving(false)
      }
    }
  }

  const handlePreviewVoice = async (canal) => {
    if (previewingChannel) return
    cleanupPreviewAudio()
    setPreviewingChannel(canal)
    setErrorMsg('')
    const selectedVoice = canal === 'box' ? draft.voz_box : draft.voz_admision

    try {
      const blobUrl = await fetchTtsPreviewAudioBlob({
        canal,
        voz: selectedVoice,
        velocidad: Number(draft.velocidad_voz)
      })
      if (!isMountedRef.current) {
        URL.revokeObjectURL(blobUrl)
        return
      }
      previewBlobUrlRef.current = blobUrl
      const audio = new Audio(blobUrl)
      previewAudioRef.current = audio

      const finish = () => {
        cleanupPreviewAudio()
        if (isMountedRef.current) {
          setPreviewingChannel(null)
        }
      }
      audio.onended = finish
      audio.onerror = finish
      await audio.play()
    } catch (err) {
      cleanupPreviewAudio()
      if (isMountedRef.current) {
        setPreviewingChannel(null)
        setErrorMsg(err?.message || 'No se pudo reproducir la prueba de voz TTS.')
      }
    }
  }

  const getSerializedQrSvg = () => {
    const svgEl = qrWrapperRef.current?.querySelector('svg')
    if (!svgEl) return ''
    const clone = svgEl.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    return new XMLSerializer().serializeToString(clone)
  }

  const handleDownloadQrSvg = () => {
    const svgString = getSerializedQrSvg()
    if (!svgString) return
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'cartel-qr-mi-turno.svg'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    onNotice('Código QR descargado en formato SVG.')
  }

  const handlePrintQrPoster = () => {
    const svgEl = qrWrapperRef.current?.querySelector('svg')
    if (!svgEl || typeof window === 'undefined') return
    const printWin = window.open('', '_blank', 'width=760,height=920')
    if (!printWin) {
      setErrorMsg('Permití las ventanas emergentes para imprimir el cartel QR.')
      return
    }

    const doc = printWin.document
    doc.documentElement.lang = 'es'
    doc.title = 'Cartel QR - Seguí tu turno'

    const style = doc.createElement('style')
    style.textContent = `
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 36px;
        font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
        color: #0f172a;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 100vh;
        background: #ffffff;
      }
      .poster {
        width: 100%;
        max-width: 560px;
        border: 3px solid #0284c7;
        border-radius: 24px;
        padding: 40px 36px;
        text-align: center;
      }
      .badge {
        display: inline-block;
        padding: 6px 14px;
        border-radius: 999px;
        background: #e0f2fe;
        color: #0369a1;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }
      h1 {
        margin: 18px 0 8px;
        font-size: 32px;
        line-height: 1.15;
      }
      p {
        margin: 0 0 26px;
        color: #475569;
        font-size: 17px;
        line-height: 1.45;
      }
      .qr-box {
        display: inline-flex;
        padding: 20px;
        border: 2px solid #cbd5e1;
        border-radius: 20px;
        background: #ffffff;
      }
      .qr-box svg {
        width: 280px;
        height: 280px;
        display: block;
      }
      .steps {
        margin: 24px 0 18px;
        padding: 16px 20px;
        border-radius: 14px;
        background: #f8fafc;
        text-align: left;
        font-size: 15px;
        line-height: 1.6;
        color: #334155;
      }
      .url {
        font-size: 13px;
        color: #64748b;
        word-break: break-all;
      }
      @media print {
        body { padding: 0; }
      }
    `
    doc.head.replaceChildren(style)

    const poster = doc.createElement('div')
    poster.className = 'poster'

    const badge = doc.createElement('span')
    badge.className = 'badge'
    badge.textContent = 'Laboratorio · Sala de Espera'

    const heading = doc.createElement('h1')
    heading.textContent = 'Seguí tu turno desde el celular'

    const intro = doc.createElement('p')
    intro.textContent =
      'Escaneá el código QR con la cámara de tu teléfono para ver tu estado en tiempo real y recibir aviso cuando te llamen.'

    const qrBox = doc.createElement('div')
    qrBox.className = 'qr-box'
    const clonedSvg = svgEl.cloneNode(true)
    clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    qrBox.appendChild(doc.importNode(clonedSvg, true))

    const steps = doc.createElement('div')
    steps.className = 'steps'
    const stepsTitle = doc.createElement('strong')
    stepsTitle.textContent = '¿Cómo funciona?'
    steps.appendChild(stepsTitle)
    steps.appendChild(doc.createElement('br'))
    steps.appendChild(doc.createTextNode('1. Escaneá este código QR.'))
    steps.appendChild(doc.createElement('br'))
    steps.appendChild(doc.createTextNode('2. Ingresá el número de tu ticket (ej. '))
    const exampleCode = doc.createElement('strong')
    exampleCode.textContent = 'Ext-01'
    steps.appendChild(exampleCode)
    steps.appendChild(doc.createTextNode(').'))
    steps.appendChild(doc.createElement('br'))
    steps.appendChild(doc.createTextNode('3. Mantené la pantalla abierta o activá las notificaciones.'))

    const urlEl = doc.createElement('div')
    urlEl.className = 'url'
    urlEl.textContent = miTurnoUrl

    poster.append(badge, heading, intro, qrBox, steps, urlEl)
    doc.body.replaceChildren(poster)

    const triggerPrint = () => {
      printWin.focus()
      printWin.print()
    }
    if (doc.readyState === 'complete') {
      setTimeout(triggerPrint, 200)
    } else {
      printWin.addEventListener('load', () => setTimeout(triggerPrint, 200), { once: true })
    }
  }

  return (
    <div className="jefa-screen__monitors-card">
      <div className="jefa-screen__monitors-header">
        <div className="jefa-screen__monitors-title-wrap">
          <Monitor className="jefa-screen__monitors-icon" />
          <div>
            <h3 className="jefa-screen__monitors-title">Monitores de Sala, Voz TTS y Cartel QR</h3>
            <p className="jefa-screen__monitors-subtitle">
              Configuración visual de privacidad en sala, voces de anuncio automático y accesos para pantallas TV
            </p>
          </div>
        </div>

        <button
          type="button"
          className="jefa-screen__monitors-refresh-btn"
          onClick={loadConfig}
          disabled={loading || saving}
          title="Recargar configuración de monitores"
        >
          <RefreshCw size={13} className={loading ? 'jefa-screen__monitors-spin' : ''} />
          <span>Recargar</span>
        </button>
      </div>

      {errorMsg && (
        <div className="jefa-screen__monitors-alert" role="alert">
          <AlertTriangle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="jefa-screen__monitors-loading">
          <span className="jefa-screen__monitors-spinner" />
          <span>Cargando configuración de monitores...</span>
        </div>
      ) : (
        <div className="jefa-screen__monitors-grid">
          <form className="jefa-screen__monitors-form" onSubmit={handleSaveConfig}>
            {/* Formato de nombre en Monitor de Box */}
            <section className="jefa-screen__monitors-section">
              <h4 className="jefa-screen__monitors-section-title">
                Visualización de paciente en Monitor de Box
              </h4>
              <p className="jefa-screen__monitors-section-desc">
                Definí cómo se muestra el nombre en la pantalla interna de Boxes (el Monitor de Admisión y /mi-turno nunca muestran nombres).
              </p>
              <div className="jefa-screen__monitors-format-grid" role="radiogroup" aria-label="Formato de nombre en Monitor de Box">
                {NAME_FORMAT_OPTIONS.map((opt) => {
                  const selected = draft.formato_nombre_box === opt.value
                  return (
                    <label
                      key={opt.value}
                      className={`jefa-screen__monitors-format-option ${
                        selected ? 'jefa-screen__monitors-format-option--active' : ''
                      }`}
                    >
                      <input
                        type="radio"
                        name="formato_nombre_box"
                        value={opt.value}
                        checked={selected}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, formato_nombre_box: e.target.value }))
                        }
                      />
                      <span className="jefa-screen__monitors-format-label">{opt.label}</span>
                      <span className="jefa-screen__monitors-format-example">{opt.example}</span>
                    </label>
                  )
                })}
              </div>
            </section>

            {/* Voces TTS y velocidad */}
            <section className="jefa-screen__monitors-section">
              <h4 className="jefa-screen__monitors-section-title">Voces y velocidad de anuncio (TTS)</h4>

              <div className="jefa-screen__monitors-voices-grid">
                <div className="jefa-screen__monitors-field">
                  <label htmlFor="monitor-voz-admision" className="jefa-screen__monitors-label">
                    Voz Monitor de Admisión
                  </label>
                  <div className="jefa-screen__monitors-voice-row">
                    <select
                      id="monitor-voz-admision"
                      className="jefa-screen__monitors-select"
                      value={draft.voz_admision}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, voz_admision: e.target.value }))
                      }
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="jefa-screen__monitors-preview-btn"
                      onClick={() => handlePreviewVoice('admision')}
                      disabled={Boolean(previewingChannel)}
                    >
                      <Volume2 size={14} />
                      <span>{previewingChannel === 'admision' ? 'Reproduciendo...' : 'Probar voz'}</span>
                    </button>
                  </div>
                </div>

                <div className="jefa-screen__monitors-field">
                  <label htmlFor="monitor-voz-box" className="jefa-screen__monitors-label">
                    Voz Monitor de Boxes
                  </label>
                  <div className="jefa-screen__monitors-voice-row">
                    <select
                      id="monitor-voz-box"
                      className="jefa-screen__monitors-select"
                      value={draft.voz_box}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, voz_box: e.target.value }))
                      }
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="jefa-screen__monitors-preview-btn"
                      onClick={() => handlePreviewVoice('box')}
                      disabled={Boolean(previewingChannel)}
                    >
                      <Volume2 size={14} />
                      <span>{previewingChannel === 'box' ? 'Reproduciendo...' : 'Probar voz'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="jefa-screen__monitors-slider-wrap">
                <div className="jefa-screen__monitors-slider-head">
                  <label htmlFor="monitor-velocidad-voz" className="jefa-screen__monitors-label">
                    Velocidad de locución
                  </label>
                  <strong className="jefa-screen__monitors-slider-val">
                    {Number(draft.velocidad_voz).toFixed(2)}x
                  </strong>
                </div>
                <input
                  id="monitor-velocidad-voz"
                  type="range"
                  min="0.85"
                  max="1.15"
                  step="0.05"
                  className="jefa-screen__monitors-range"
                  value={draft.velocidad_voz}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      velocidad_voz: parseFloat(e.target.value)
                    }))
                  }
                />
                <div className="jefa-screen__monitors-range-scale">
                  <span>0.85x (Más pausado)</span>
                  <span>1.00x (Normal)</span>
                  <span>1.15x (Más ágil)</span>
                </div>
              </div>
            </section>

            <div className="jefa-screen__monitors-form-actions">
              <button
                type="submit"
                className={`jefa-screen__monitors-save-btn ${
                  justSaved ? 'jefa-screen__monitors-save-btn--saved' : ''
                }`}
                disabled={!isDirty || saving}
              >
                {saving ? (
                  <>
                    <span className="jefa-screen__monitors-spinner jefa-screen__monitors-spinner--btn" />
                    <span>Guardando...</span>
                  </>
                ) : justSaved ? (
                  <>
                    <Check size={15} />
                    <span>Cambios guardados</span>
                  </>
                ) : (
                  <>
                    <Save size={15} />
                    <span>Guardar configuración</span>
                  </>
                )}
              </button>
            </div>

            {/* Accesos rápidos a pantallas + enlace a Seguridad de Monitor Box */}
            <section className="jefa-screen__monitors-links-box">
              <div className="jefa-screen__monitors-links-row">
                <a
                  href="/monitor/admision"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="jefa-screen__monitors-link-btn"
                >
                  <Tv size={15} />
                  <span>Abrir Monitor Admisión</span>
                  <ExternalLink size={13} />
                </a>

                <a
                  href="/monitor/box"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="jefa-screen__monitors-link-btn"
                >
                  <Monitor size={15} />
                  <span>Abrir Monitor de Box</span>
                  <ExternalLink size={13} />
                </a>

                <button
                  type="button"
                  className="jefa-screen__monitors-security-link"
                  onClick={onOpenSecurityTab}
                >
                  <ShieldAlert size={15} />
                  <span>Configurar clave / desbloqueo Monitor Box</span>
                </button>
              </div>
            </section>
          </form>

          {/* Vista previa Cartel QR para /mi-turno */}
          <aside className="jefa-screen__monitors-qr-panel">
            <div className="jefa-screen__monitors-qr-header">
              <QrCode size={18} className="jefa-screen__monitors-qr-icon" />
              <div>
                <h4 className="jefa-screen__monitors-qr-title">Cartel QR para Sala de Espera</h4>
                <p className="jefa-screen__monitors-qr-subtitle">
                  Seguimiento móvil en tiempo real sin datos personales
                </p>
              </div>
            </div>

            <div className="jefa-screen__monitors-qr-poster">
              <span className="jefa-screen__monitors-qr-badge">Seguí tu turno</span>
              <div className="jefa-screen__monitors-qr-frame" ref={qrWrapperRef}>
                <QRCodeSVG
                  value={miTurnoUrl}
                  size={180}
                  level="M"
                  includeMargin={true}
                />
              </div>
              <p className="jefa-screen__monitors-qr-caption">
                Escaneá con tu celular para seguir tu llamado en vivo
              </p>
              <code className="jefa-screen__monitors-qr-url">{miTurnoUrl}</code>
            </div>

            <div className="jefa-screen__monitors-qr-actions">
              <button
                type="button"
                className="jefa-screen__monitors-qr-btn jefa-screen__monitors-qr-btn--primary"
                onClick={handlePrintQrPoster}
              >
                <Printer size={15} />
                <span>Imprimir cartel QR</span>
              </button>
              <button
                type="button"
                className="jefa-screen__monitors-qr-btn"
                onClick={handleDownloadQrSvg}
              >
                <Download size={15} />
                <span>Descargar SVG</span>
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
