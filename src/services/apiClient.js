import ENVIRONMENT from '../config/enviroment.config'

/**
 * Cliente HTTP unificado para SGTP.
 * Maneja peticiones REST, credenciales de sesión (cookies),
 * subida de archivos multipart y extracción de errores de Django REST Framework.
 */

const BASE_URL = ENVIRONMENT.URL_API.replace(/\/$/, '')
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

let csrfBootstrapPromise = null

export function getCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) return null
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`))
  return match && match[1] ? decodeURIComponent(match[1]) : null
}

async function ensureCsrfCookie() {
  const existing = getCookie('csrftoken')
  if (existing) return existing

  if (!csrfBootstrapPromise) {
    csrfBootstrapPromise = (async () => {
      try {
        const res = await fetch(`${BASE_URL}/auth/csrf/`, {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store'
        })
        let tokenFromCookie = getCookie('csrftoken')
        if (!tokenFromCookie && res.ok) {
          try {
            const contentType = res.headers.get('content-type') || ''
            if (contentType.includes('application/json')) {
              const data = await res.json()
              if (data?.csrfToken) tokenFromCookie = data.csrfToken
              else if (data?.csrf_token) tokenFromCookie = data.csrf_token
            }
          } catch {
            // Ignorar si la respuesta no tiene JSON
          }
        }
        return tokenFromCookie
      } finally {
        csrfBootstrapPromise = null
      }
    })()
  }

  return csrfBootstrapPromise
}

async function handleResponse(response, endpoint = '', responseType = null, { suppressAuthEvent = false } = {}) {
  const contentType = response.headers.get('content-type') || ''
  const isBinaryContentType =
    contentType.includes('application/pdf') ||
    contentType.includes('application/octet-stream') ||
    contentType.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') ||
    contentType.includes('application/vnd.ms-excel')

  if (isBinaryContentType || (response.ok && responseType === 'blob')) {
    if (!response.ok) {
      throw new Error(`Error en descarga (${response.status}): ${response.statusText}`)
    }
    return response.blob()
  }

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

  if (!response.ok) {
    let errorMsg = `Error HTTP ${response.status}`
    if (data) {
      if (typeof data.detail === 'string') {
        errorMsg = data.detail
      } else if (typeof data.error === 'string') {
        errorMsg = data.detail ? `${data.error}: ${data.detail}` : data.error
      } else if (typeof data.mensaje === 'string') {
        errorMsg = data.mensaje
      } else if (typeof data === 'object') {
        const fieldErrors = Object.entries(data)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
          .join(' | ')
        if (fieldErrors) errorMsg = fieldErrors
      }
    }

    // Si la sesión expiró o no hay credenciales (401 o 403 de DRF), notificar para limpiar estado local
    const isAuthEndpoint = endpoint.includes('/auth/login') || endpoint.includes('/auth/emergency-unlock')
    const isUnauthenticated =
      response.status === 401 ||
      (response.status === 403 &&
        typeof data?.detail === 'string' &&
        data.detail.toLowerCase().includes('credenciales'))

    if (isUnauthenticated && !isAuthEndpoint && !suppressAuthEvent && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:unauthorized', { detail: { message: errorMsg } }))
    }

    const err = new Error(errorMsg)
    err.status = response.status
    err.data = data
    throw err
  }

  return data
}

export async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`
  const {
    headers = {},
    body,
    responseType = null,
    suppressAuthEvent = false,
    ...customConfig
  } = options

  const method = String(customConfig.method || 'GET').toUpperCase()
  const credentials = customConfig.credentials || 'include'

  const defaultHeaders = {}
  let processedBody = body

  // Si no es FormData, fijar Content-Type json
  if (!(body instanceof FormData)) {
    defaultHeaders['Content-Type'] = 'application/json'
    if (body && typeof body === 'object') {
      processedBody = JSON.stringify(body)
    }
  }

  const finalHeaders = {
    ...defaultHeaders,
    ...headers
  }

  if (MUTATION_METHODS.has(method) && credentials !== 'omit') {
    const hasCsrfHeader = Object.keys(finalHeaders).some(
      (key) => key.toLowerCase() === 'x-csrftoken'
    )
    if (!hasCsrfHeader) {
      const csrfToken = getCookie('csrftoken') || (await ensureCsrfCookie())
      if (csrfToken) {
        finalHeaders['X-CSRFToken'] = csrfToken
      }
    }
  }

  const config = {
    method,
    credentials,
    ...customConfig,
    headers: finalHeaders,
    body: processedBody
  }

  const response = await fetch(url, config)
  return handleResponse(response, endpoint, responseType, {
    suppressAuthEvent: suppressAuthEvent || credentials === 'omit'
  })
}

export function publicRequest(endpoint, options = {}) {
  return request(endpoint, {
    cache: 'no-store',
    ...options,
    credentials: 'omit',
    suppressAuthEvent: true
  })
}

export const publicApiClient = {
  get: (endpoint, options = {}) => publicRequest(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options = {}) => publicRequest(endpoint, { ...options, method: 'POST', body })
}

export const apiClient = {
  get: (endpoint, options = {}) => request(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'PUT', body }),
  patch: (endpoint, body, options = {}) => request(endpoint, { ...options, method: 'PATCH', body }),
  delete: (endpoint, options = {}) => request(endpoint, { ...options, method: 'DELETE' }),
  upload: (endpoint, formData, options = {}) =>
    request(endpoint, { ...options, method: 'POST', body: formData }),
  download: (endpoint, options = {}) =>
    request(endpoint, { ...options, method: 'GET', responseType: 'blob' })
}

export default apiClient
