import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ShieldAlert,
  ShieldCheck,
  Unlock,
  KeyRound,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff
} from 'lucide-react'
import {
  fetchMonitorAdminConfigApi,
  updateMonitorAdminConfigApi,
  restituirMonitorBoxApi
} from '../../../../services/monitorService'
import './MonitorBoxSecurityCard.css'

function formatLockoutTimestamp(value) {
  if (!value) return 'No registrado'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return parsed.toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export default function MonitorBoxSecurityCard({
  onNotice = () => {},
  refreshSignal = 0
}) {
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [isRestoring, setIsRestoring] = useState(false)
  const [isSavingPasscode, setIsSavingPasscode] = useState(false)
  const [newPasscode, setNewPasscode] = useState('')
  const [confirmPasscode, setConfirmPasscode] = useState('')
  const [showPasscodes, setShowPasscodes] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [passcodeError, setPasscodeError] = useState('')
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const loadSecurityStatus = useCallback(async () => {
    setLoading(true)
    setErrorMsg('')
    try {
      const data = await fetchMonitorAdminConfigApi()
      if (!isMountedRef.current) return
      setConfig(data)
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al cargar seguridad de Monitor Box:', err)
      setErrorMsg(err?.message || 'No se pudo consultar el estado de seguridad del Monitor de Box.')
    } finally {
      if (isMountedRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    loadSecurityStatus()
  }, [loadSecurityStatus, refreshSignal])

  const isBlocked = Boolean(config?.monitor_box_bloqueado)
  const failedAttempts = Math.min(3, Math.max(0, Number(config?.intentos_fallidos_box || 0)))
  const hasPasscodeConfigured =
    (config?.clave_box_configurada ?? config?.clave_configurada) !== false

  const handleRestoreMonitorBox = async () => {
    if (isRestoring) return
    setIsRestoring(true)
    setErrorMsg('')
    try {
      const updated = await restituirMonitorBoxApi()
      if (!isMountedRef.current) return
      const restoredCfg = updated?.config && typeof updated.config === 'object' ? updated.config : updated
      setConfig((prev) => ({
        ...(prev || {}),
        ...(restoredCfg && typeof restoredCfg === 'object' ? restoredCfg : {}),
        monitor_box_bloqueado: false,
        intentos_fallidos_box: 0,
        bloqueado_en: null
      }))
      await loadSecurityStatus()
      onNotice('Monitor de Box restituido y desbloqueado correctamente.')
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al restituir Monitor de Box:', err)
      setErrorMsg(err?.message || 'No se pudo restituir el Monitor de Box.')
    } finally {
      if (isMountedRef.current) {
        setIsRestoring(false)
      }
    }
  }

  const handleUpdatePasscode = async (event) => {
    event.preventDefault()
    if (isSavingPasscode) return

    const trimmed = newPasscode.trim()
    const trimmedConfirm = confirmPasscode.trim()

    if (trimmed.length < 4) {
      setPasscodeError('La nueva clave debe tener al menos 4 caracteres.')
      return
    }
    if (trimmed !== trimmedConfirm) {
      setPasscodeError('La confirmación no coincide con la nueva clave ingresada.')
      return
    }

    setPasscodeError('')
    setErrorMsg('')
    setIsSavingPasscode(true)
    try {
      const updated = await updateMonitorAdminConfigApi({
        nueva_clave_box: trimmed
      })
      if (!isMountedRef.current) return
      setConfig((prev) => ({
        ...(prev || {}),
        ...(updated && typeof updated === 'object' ? updated : {}),
        clave_box_configurada: true,
        monitor_box_bloqueado: false,
        intentos_fallidos_box: 0
      }))
      setNewPasscode('')
      setConfirmPasscode('')
      onNotice('Clave del Monitor de Box actualizada. Las pantallas conectadas deberán reingresar la nueva clave.')
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al actualizar clave de Monitor Box:', err)
      setPasscodeError(err?.message || 'No se pudo actualizar la clave del Monitor de Box.')
    } finally {
      if (isMountedRef.current) {
        setIsSavingPasscode(false)
      }
    }
  }

  return (
    <section
      className="jefa-screen__monitor-sec-card"
      aria-label="Seguridad del Monitor de Box"
    >
      <div className="jefa-screen__monitor-sec-header">
        <div className="jefa-screen__monitor-sec-title-wrap">
          {isBlocked ? (
            <ShieldAlert className="jefa-screen__monitor-sec-icon jefa-screen__monitor-sec-icon--blocked" />
          ) : (
            <ShieldCheck className="jefa-screen__monitor-sec-icon" />
          )}
          <div>
            <h3 className="jefa-screen__monitor-sec-title">
              Seguridad y Acceso del Monitor de Box
            </h3>
            <p className="jefa-screen__monitor-sec-subtitle">
              Control de clave de acceso para la pantalla interna de Boxes (muestra nombres de pacientes) y restitución ante bloqueos
            </p>
          </div>
        </div>

        <button
          type="button"
          className="jefa-screen__monitor-sec-refresh"
          onClick={loadSecurityStatus}
          disabled={loading || isRestoring || isSavingPasscode}
        >
          <RefreshCw size={13} className={loading ? 'jefa-screen__monitor-sec-spin' : ''} />
          <span>Actualizar estado</span>
        </button>
      </div>

      {errorMsg && (
        <div className="jefa-screen__monitor-sec-alert" role="alert">
          <AlertTriangle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && !config ? (
        <div className="jefa-screen__monitor-sec-loading">
          Consultando estado de seguridad del Monitor de Box...
        </div>
      ) : (
        <div className="jefa-screen__monitor-sec-grid">
          {/* Estado actual y restitución */}
          <div
            className={`jefa-screen__monitor-sec-status-box ${
              isBlocked
                ? 'jefa-screen__monitor-sec-status-box--blocked'
                : 'jefa-screen__monitor-sec-status-box--active'
            }`}
          >
            <div className="jefa-screen__monitor-sec-status-top">
              <span
                className={`jefa-screen__monitor-sec-pill ${
                  isBlocked
                    ? 'jefa-screen__monitor-sec-pill--blocked'
                    : 'jefa-screen__monitor-sec-pill--active'
                }`}
              >
                {isBlocked ? (
                  <>
                    <ShieldAlert size={14} />
                    <span>Bloqueado (3 intentos fallidos)</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    <span>Activo</span>
                  </>
                )}
              </span>

              {!hasPasscodeConfigured && (
                <span className="jefa-screen__monitor-sec-pill jefa-screen__monitor-sec-pill--warn">
                  Sin clave configurada
                </span>
              )}
            </div>

            <div className="jefa-screen__monitor-sec-metrics">
              <div className="jefa-screen__monitor-sec-metric">
                <span className="jefa-screen__monitor-sec-metric-label">Intentos fallidos:</span>
                <strong className="jefa-screen__monitor-sec-metric-value">
                  {failedAttempts} / 3
                </strong>
              </div>

              {isBlocked && (
                <>
                  <div className="jefa-screen__monitor-sec-metric">
                    <span className="jefa-screen__monitor-sec-metric-label">Bloqueado en:</span>
                    <strong className="jefa-screen__monitor-sec-metric-value">
                      {formatLockoutTimestamp(config?.bloqueado_en)}
                    </strong>
                  </div>
                  <div className="jefa-screen__monitor-sec-metric">
                    <span className="jefa-screen__monitor-sec-metric-label">Última IP de fallo:</span>
                    <strong className="jefa-screen__monitor-sec-metric-value">
                      {config?.ultima_ip_fallo || 'No registrada'}
                    </strong>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              className={`jefa-screen__monitor-sec-restore-btn ${
                isBlocked ? 'jefa-screen__monitor-sec-restore-btn--urgent' : ''
              }`}
              onClick={handleRestoreMonitorBox}
              disabled={isRestoring || (!isBlocked && failedAttempts === 0)}
              title={
                isBlocked || failedAttempts > 0
                  ? 'Desbloquear el Monitor de Box y reiniciar el contador de intentos fallidos'
                  : 'El Monitor de Box se encuentra activo sin intentos fallidos'
              }
            >
              <Unlock size={16} />
              <span>
                {isRestoring
                  ? 'Restituyendo...'
                  : 'Restituir / Desbloquear Monitor de Box'}
              </span>
            </button>
          </div>

          {/* Formulario para definir o cambiar la clave */}
          <form className="jefa-screen__monitor-sec-form" onSubmit={handleUpdatePasscode}>
            <div className="jefa-screen__monitor-sec-form-head">
              <KeyRound size={17} className="jefa-screen__monitor-sec-form-icon" />
              <div>
                <h4 className="jefa-screen__monitor-sec-form-title">
                  Definir / Cambiar clave del Monitor de Box
                </h4>
                <p className="jefa-screen__monitor-sec-form-desc">
                  Mínimo 4 caracteres. Al cambiar la clave, se revocan las sesiones activas en pantallas de Box.
                </p>
              </div>
            </div>

            <div className="jefa-screen__monitor-sec-inputs">
              <div className="jefa-screen__monitor-sec-field">
                <label htmlFor="monitor-box-nueva-clave" className="jefa-screen__monitor-sec-label">
                  Nueva clave (mín. 4 caracteres)
                </label>
                <div className="jefa-screen__monitor-sec-input-wrap">
                  <input
                    id="monitor-box-nueva-clave"
                    type={showPasscodes ? 'text' : 'password'}
                    className="jefa-screen__monitor-sec-input"
                    value={newPasscode}
                    minLength={4}
                    autoComplete="new-password"
                    placeholder="Ingresar nueva clave"
                    onChange={(e) => {
                      setPasscodeError('')
                      setNewPasscode(e.target.value)
                    }}
                  />
                  <button
                    type="button"
                    className="jefa-screen__monitor-sec-eye-btn"
                    onClick={() => setShowPasscodes((prev) => !prev)}
                    aria-label={showPasscodes ? 'Ocultar clave' : 'Mostrar clave'}
                  >
                    {showPasscodes ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="jefa-screen__monitor-sec-field">
                <label htmlFor="monitor-box-confirmar-clave" className="jefa-screen__monitor-sec-label">
                  Confirmar clave
                </label>
                <input
                  id="monitor-box-confirmar-clave"
                  type={showPasscodes ? 'text' : 'password'}
                  className="jefa-screen__monitor-sec-input"
                  value={confirmPasscode}
                  minLength={4}
                  autoComplete="new-password"
                  placeholder="Repetir nueva clave"
                  onChange={(e) => {
                    setPasscodeError('')
                    setConfirmPasscode(e.target.value)
                  }}
                />
              </div>
            </div>

            {passcodeError && (
              <div className="jefa-screen__monitor-sec-form-error" role="alert">
                {passcodeError}
              </div>
            )}

            <button
              type="submit"
              className="jefa-screen__monitor-sec-submit-btn"
              disabled={isSavingPasscode || !newPasscode || !confirmPasscode}
            >
              <KeyRound size={15} />
              <span>{isSavingPasscode ? 'Guardando clave...' : 'Guardar nueva clave'}</span>
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
