import apiClient from './apiClient'
import { normalizePersonFields } from '../utils/personName.utils'

/**
 * Servicio de autenticación asistencial contra SGTP Backend.
 * Gestiona inicio de sesión, cierre de sesión y desbloqueo administrativo de cuentas.
 */

export function normalizeAuthUser(usuario = {}, fallbackEmail = '') {
  if (!usuario || typeof usuario !== 'object') return null
  const idPersonal = usuario.id_personal ?? usuario.id ?? null
  if (!idPersonal) return null

  return normalizePersonFields({
    id: idPersonal,
    id_personal: idPersonal,
    email: usuario.email || fallbackEmail || '',
    nombre: usuario.nombre || '',
    apellidos: usuario.apellidos || '',
    matricula: usuario.matricula || '',
    rol: usuario.rol || '',
    inicio_turno: usuario.inicio_turno,
    fin_turno: usuario.fin_turno,
    dias_laborales_detalle: usuario.dias_laborales_detalle,
    dentro_horario: true
  })
}

export async function loginApi(email, password) {
  const sanitizedEmail = String(email || '').trim().toLowerCase()
  const payload = {
    email: sanitizedEmail,
    password: String(password || '')
  }

  const response = await apiClient.post('/auth/login/', payload)

  // El backend retorna: { mensaje: "...", usuario: { id_personal, email, matricula, nombre, apellidos, rol, inicio_turno, fin_turno, dias_laborales_detalle } }
  const normalizedUser = normalizeAuthUser(response?.usuario, sanitizedEmail)

  return {
    user: normalizedUser,
    mensaje: response?.mensaje
  }
}

export async function logoutApi() {
  try {
    return await apiClient.post('/auth/logout/')
  } catch (error) {
    if (error?.data?.error === 'PACIENTE_EN_ATENCION') {
      throw error
    }
    console.warn('Advertencia al cerrar sesión en el servidor:', error)
    return { mensaje: 'Sesión finalizada localmente.' }
  }
}

export async function fetchCurrentSessionApi() {
  try {
    const response = await apiClient.get('/auth/session/', { suppressAuthEvent: true })
    const normalizedUser = normalizeAuthUser(response?.usuario || response)
    if (!normalizedUser) {
      return { unauthenticated: true, user: null }
    }
    return { unauthenticated: false, user: normalizedUser }
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) {
      return { unauthenticated: true, user: null }
    }
    return null
  }
}


export async function unlockUserApi(idPersonal) {
  const payload = {
    id_personal: Number(idPersonal)
  }
  return await apiClient.post('/auth/desbloquear/', payload)
}

export async function lockUserApi(idPersonal, motivo = '') {
  const payload = {
    id_personal: Number(idPersonal),
    motivo: String(motivo || '')
  }
  return await apiClient.patch('/auth/bloquear/', payload)
}
