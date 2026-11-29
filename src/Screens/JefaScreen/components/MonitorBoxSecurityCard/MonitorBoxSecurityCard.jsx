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

const MIN_KIOSK_PASSCODE_LENGTH = 8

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
  const [isSavingTotemPasscode, setIsSavingTotemPasscode] = useState(false)
  const [newTotemPasscode, setNewTotemPasscode] = useState('')
  const [confirmTotemPasscode, setConfirmTotemPasscode] = useState('')
  const [showTotemPasscodes, setShowTotemPasscodes] = useState(false)
  const [totemPasscodeError, setTotemPasscodeError] = useState('')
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
  const maxBoxAttempts = Math.max(1, Number(config?.max_intentos_box || 5))
  const failedAttempts = Math.min(maxBoxAttempts, Math.max(0, Number(config?.intentos_fallidos_box || 0)))
  const hasPasscodeConfigured =
    (config?.clave_box_configurada ?? config?.clave_configurada) !== false
  const hasTotemPasscodeConfigured = Boolean(config?.clave_totem_configurada)
  const totemTokenVersion = Number(config?.token_version_totem || 1)
  const maxTotemAttempts = Math.max(1, Number(config?.max_intentos_totem || 5))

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

    if (trimmed.length < MIN_KIOSK_PASSCODE_LENGTH) {
      setPasscodeError(`La nueva clave debe tener al menos ${MIN_KIOSK_PASSCODE_LENGTH} caracteres.`)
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

  const handleUpdateTotemPasscode = async (event) => {
    event.preventDefault()
    if (isSavingTotemPasscode) return

    const trimmed = newTotemPasscode.trim()
    const trimmedConfirm = confirmTotemPasscode.trim()

    if (trimmed.length < MIN_KIOSK_PASSCODE_LENGTH) {
      setTotemPasscodeError(
        `La clave del Tótem debe tener al menos ${MIN_KIOSK_PASSCODE_LENGTH} caracteres.`
      )
      return
    }
    if (trimmed !== trimmedConfirm) {
      setTotemPasscodeError('La confirmación no coincide con la nueva clave del Tótem.')
      return
    }

    setTotemPasscodeError('')
    setErrorMsg('')
    setIsSavingTotemPasscode(true)
    try {
      const updated = await updateMonitorAdminConfigApi({
        nueva_clave_totem: trimmed
      })
      if (!isMountedRef.current) return
      setConfig((prev) => ({
        ...(prev || {}),
        ...(updated && typeof updated === 'object' ? updated : {}),
        clave_totem_configurada: true
      }))
      setNewTotemPasscode('')
      setConfirmTotemPasscode('')
      onNotice('Clave del Tótem actualizada correctamente. Los dispositivos deberán autorizarse con la nueva clave.')
    } catch (err) {
      if (!isMountedRef.current) return
      console.error('Error al actualizar clave del Tótem:', err)
      setTotemPasscodeError(err?.message || 'No se pudo actualizar la clave del Tótem.')
    } finally {
      if (isMountedRef.current) {
        setIsSavingTotemPasscode(false)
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
              Seguridad y Acceso de Pantallas (Monitor de Box y Tótem)
            </h3>
            <p className="jefa-screen__monitor-sec-subtitle">
              Control de claves de acceso para Monitor de Boxes y Tótem de autoservicio (mínimo {MIN_KIOSK_PASSCODE_LENGTH} caracteres)
            </p>
          </div>
        </div>

        <button
          type="button"
          className="jefa-screen__monitor-sec-refresh"
          onClick={loadSecurityStatus}
          disabled={loading || isRestoring || isSavingPasscode || isSavingTotemPasscode}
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
                    <span>Bloqueado ({maxBoxAttempts} intentos fallidos)</span>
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
                  {failedAttempts} / {maxBoxAttempts}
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
                  Mínimo {MIN_KIOSK_PASSCODE_LENGTH} caracteres. Al cambiar la clave, se revocan las sesiones activas en pantallas de Box.
                </p>
              </div>
            </div>

            <div className="jefa-screen__monitor-sec-inputs">
              <div className="jefa-screen__monitor-sec-field">
                <label htmlFor="monitor-box-nueva-clave" className="jefa-screen__monitor-sec-label">
                  Nueva clave (mín. {MIN_KIOSK_PASSCODE_LENGTH} caracteres)
                </label>
                <div className="jefa-screen__monitor-sec-input-wrap">
                  <input
                    id="monitor-box-nueva-clave"
                    type={showPasscodes ? 'text' : 'password'}
                    className="jefa-screen__monitor-sec-input"
                    value={newPasscode}
                    minLength={MIN_KIOSK_PASSCODE_LENGTH}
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
                  minLength={MIN_KIOSK_PASSCODE_LENGTH}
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

          {/* Estado actual del Tótem */}
          <div
            className={`jefa-screen__monitor-sec-status-box ${
              hasTotemPasscodeConfigured
                ? 'jefa-screen__monitor-sec-status-box--active'
                : 'jefa-screen__monitor-sec-status-box--blocked'
            }`}
          >
            <div className="jefa-screen__monitor-sec-status-top">
              <span
                className={`jefa-screen__monitor-sec-pill ${
                  hasTotemPasscodeConfigured
                    ? 'jefa-screen__monitor-sec-pill--active'
                    : 'jefa-screen__monitor-sec-pill--warn'
                }`}
              >
                {hasTotemPasscodeConfigured ? (
                  <>
                    <CheckCircle2 size={14} />
                    <span>Tótem configurado</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert size={14} />
                    <span>Tótem sin clave configurada</span>
                  </>
                )}
              </span>
            </div>

            <div className="jefa-screen__monitor-sec-metrics">
              <div className="jefa-screen__monitor-sec-metric">
                <span className="jefa-screen__monitor-sec-metric-label">Versión de token Tótem:</span>
                <strong className="jefa-screen__monitor-sec-metric-value">
                  v{totemTokenVersion}
                </strong>
              </div>
              <div className="jefa-screen__monitor-sec-metric">
                <span className="jefa-screen__monitor-sec-metric-label">Protección por IP:</span>
                <strong className="jefa-screen__monitor-sec-metric-value">
                  Lockout tras {maxTotemAttempts} fallos (15 min)
                </strong>
              </div>
            </div>
          </div>

          {/* Formulario para definir o rotar la clave del Tótem */}
          <form className="jefa-screen__monitor-sec-form" onSubmit={handleUpdateTotemPasscode}>
            <div className="jefa-screen__monitor-sec-form-head">
              <KeyRound size={17} className="jefa-screen__monitor-sec-form-icon" />
              <div>
                <h4 className="jefa-screen__monitor-sec-form-title">
                  Definir / Rotar clave del Tótem de Autoservicio
                </h4>
                <p className="jefa-screen__monitor-sec-form-desc">
                  Mínimo {MIN_KIOSK_PASSCODE_LENGTH} caracteres. Al rotar la clave, las terminales de Tótem deberán volver a autorizarse.
                </p>
              </div>
            </div>

            <div className="jefa-screen__monitor-sec-inputs">
              <div className="jefa-screen__monitor-sec-field">
                <label htmlFor="totem-nueva-clave" className="jefa-screen__monitor-sec-label">
                  Nueva clave Tótem (mín. {MIN_KIOSK_PASSCODE_LENGTH} caracteres)
                </label>
                <div className="jefa-screen__monitor-sec-input-wrap">
                  <input
                    id="totem-nueva-clave"
                    type={showTotemPasscodes ? 'text' : 'password'}
                    className="jefa-screen__monitor-sec-input"
                    value={newTotemPasscode}
                    minLength={MIN_KIOSK_PASSCODE_LENGTH}
                    autoComplete="new-password"
                    placeholder="Ingresar clave del Tótem"
                    onChange={(e) => {
                      setTotemPasscodeError('')
                      setNewTotemPasscode(e.target.value)
                    }}
                  />
                  <button
                    type="button"
                    className="jefa-screen__monitor-sec-eye-btn"
                    onClick={() => setShowTotemPasscodes((prev) => !prev)}
                    aria-label={showTotemPasscodes ? 'Ocultar clave del Tótem' : 'Mostrar clave del Tótem'}
                  >
                    {showTotemPasscodes ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="jefa-screen__monitor-sec-field">
                <label htmlFor="totem-confirmar-clave" className="jefa-screen__monitor-sec-label">
                  Confirmar clave Tótem
                </label>
                <input
                  id="totem-confirmar-clave"
                  type={showTotemPasscodes ? 'text' : 'password'}
                  className="jefa-screen__monitor-sec-input"
                  value={confirmTotemPasscode}
                  minLength={MIN_KIOSK_PASSCODE_LENGTH}
                  autoComplete="new-password"
                  placeholder="Repetir clave del Tótem"
                  onChange={(e) => {
                    setTotemPasscodeError('')
                    setConfirmTotemPasscode(e.target.value)
                  }}
                />
              </div>
            </div>

            {totemPasscodeError && (
              <div className="jefa-screen__monitor-sec-form-error" role="alert">
                {totemPasscodeError}
              </div>
            )}

            <button
              type="submit"
              className="jefa-screen__monitor-sec-submit-btn"
              disabled={isSavingTotemPasscode || !newTotemPasscode || !confirmTotemPasscode}
            >
              <KeyRound size={15} />
              <span>{isSavingTotemPasscode ? 'Guardando clave...' : 'Guardar clave del Tótem'}</span>
            </button>
          </form>
        </div>
      )}
    </section>
  )
}
