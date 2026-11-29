import ENVIRONMENT from '../config/enviroment.config'
import apiClient, { publicApiClient } from './apiClient'

export const TOTEM_TOKEN_KEY = 'sgtp_totem_device_token'
const BASE_API_URL = (ENVIRONMENT.URL_API || '/api').replace(/\/+$/, '')

export function getTotemToken() {
  try {
    const token = localStorage.getItem(TOTEM_TOKEN_KEY)
    return token && typeof token === 'string' && token.trim() ? token.trim() : null
  } catch {
    return null
  }
}

export function setTotemToken(token) {
  try {
    if (!token) {
      localStorage.removeItem(TOTEM_TOKEN_KEY)
      return
    }
    localStorage.setItem(TOTEM_TOKEN_KEY, String(token).trim())
  } catch {
    // Ignore storage errors
  }
}

export function clearTotemToken() {
  try {
    localStorage.removeItem(TOTEM_TOKEN_KEY)
  } catch {
    // Ignore storage errors
  }
}

async function parseTotemJsonResponse(response) {
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    try {
      return await response.json()
    } catch {
      return null
    }
  }
  try {
    const text = await response.text()
    return text ? { detail: text } : {}
  } catch {
    return {}
  }
}

/**
 * Servicio de Turnos de Recepción y Tótem de Autoservicio.
 */
export const receptionService = {
  /**
   * Consulta el estado de acceso del Tótem (clave configurada, bloqueo por IP y validez del token).
   * Usa cliente público aislado (credentials: 'omit') sin disparar auth:unauthorized.
   */
  async getTotemAccessStatus(tokenOverride = null) {
    const token = tokenOverride || getTotemToken()
    return publicApiClient.get('/monitores/totem/estado-acceso/', {
      headers: token ? { 'X-Totem-Token': token } : {}
    })
  },

  /**
   * Desbloquea el Tótem con la clave configurada por Jefatura.
   * Retorna { ok, status, data } sin arrastrar cookies ni disparar eventos de sesión de staff.
   */
  async unlockTotem(clave) {
    const response = await fetch(`${BASE_API_URL}/monitores/totem/desbloquear/`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ clave: String(clave || '') })
    })

    const data = await parseTotemJsonResponse(response)
    return {
      ok: response.ok,
      status: response.status,
      data
    }
  },

  /**
   * Emite un turno desde la pantalla del Tótem de autoservicio.
   * Usa cliente público aislado (credentials: 'omit') y cabecera X-Totem-Token.
   * @param {{ dni: string, prefijo: string, token?: string|null }} data
   */
  async emitirTurnoTotem({ dni, prefijo, token = null }) {
    const totemToken = token || getTotemToken() || ''
    return publicApiClient.post(
      '/turnos-recepcion/totem/',
      {
        dni: String(dni || '').trim(),
        prefijo: String(prefijo || '').trim()
      },
      {
        headers: totemToken ? { 'X-Totem-Token': totemToken } : {}
      }
    )
  },

  /**
   * Obtiene la lista de turnos en espera activa en recepción para el día de hoy.
   */
  async getTurnosPendientes() {
    return apiClient.get('/turnos-recepcion/pendientes/')
  },

  /**
   * Obtiene la lista de turnos actualmente en atención en recepción para el día de hoy.
   */
  async getTurnosEnAtencion() {
    return apiClient.get('/turnos-recepcion/en-atencion/')
  },

  /**
   * Convoca a un paciente desde la cola de recepción a mostrador.
   * @param {string} id UUID del turno
   */
  async llamarTurno(id) {
    return apiClient.post(`/turnos-recepcion/${id}/llamar/`)
  },

  /**
   * Vuelve a llamar a un paciente cuyo turno ya está en atención en recepción (máx. 3 llamados).
   * @param {string} id UUID del turno
   */
  async rellamarTurno(id) {
    return apiClient.post(`/turnos-recepcion/${id}/rellamar/`)
  },

  /**
   * Marca un turno de recepción como finalizado cuando el paciente es admitido.
   * @param {string} id UUID del turno
   */
  async finalizarTurno(id) {
    return apiClient.post(`/turnos-recepcion/${id}/finalizar/`)
  },

  /**
   * Cancela un turno de recepción (ej. paciente ausente en sala).
   * @param {string} id UUID del turno
   * @param {string} motivo Motivo de cancelación
   */
  async cancelarTurno(id, motivo = '') {
    return apiClient.post(`/turnos-recepcion/${id}/cancelar/`, {
      motivo: String(motivo || '').trim()
    })
  },

  /**
   * Reserva temporalmente un número de llamado manual en mostrador para sincronizarlo con el Tótem.
   * @param {{ prefijo: string, numero: string|number, reservationToken: string }} data
   */
  async reservarNumeroManual({ prefijo, numero, reservationToken }) {
    return reservarNumeroManualApi({ prefijo, numero, reservationToken })
  },

  /**
   * Libera una reserva manual activa asociada al reservationToken.
   * @param {string} reservationToken
   */
  async liberarReservaManual(reservationToken) {
    return liberarReservaManualApi(reservationToken)
  }
}

export async function reservarNumeroManualApi({ prefijo, numero, reservationToken }) {
  return apiClient.post('/turnos-recepcion/reservar-manual/', {
    prefijo: String(prefijo || '').trim(),
    numero: Number(String(numero ?? '').replace(/\D/g, '')),
    reservation_token: String(reservationToken || '').trim()
  })
}

export async function liberarReservaManualApi(reservationToken) {
  const token = String(reservationToken || '').trim()
  if (!token) return { released: false }
  return apiClient.post('/turnos-recepcion/liberar-reserva-manual/', {
    reservation_token: token
  })
}

export default receptionService
