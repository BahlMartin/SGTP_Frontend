import { createContext, useState, useEffect, useCallback, useContext } from 'react'
import { loginApi, logoutApi, fetchCurrentSessionApi } from '../services/authService'

const SESSION_INDICATOR_KEY = 'sgtp_session_active'
const LEGACY_SESSION_KEYS = ['sgtp_session_user', 'token', 'sgtp_session_token']
const ADMISSION_DRAFT_KEY = 'sgtp_admision_form_draft'
const ADMISSION_ACTIVE_TURNO_KEY = 'sgtp_admision_active_turno'
const ADMISSION_PRINTED_LABELS_PREFIX = 'sgtp_admision_printed_labels_'
const ADMISSION_STATE_CHANGED_EVENT = 'sgtp:admision_state_changed'

function removePrefixedKeys(storage, prefix) {
  if (!storage) return
  try {
    for (let i = storage.length - 1; i >= 0; i -= 1) {
      const key = storage.key(i)
      if (key && key.startsWith(prefix)) {
        storage.removeItem(key)
      }
    }
  } catch {
    // Ignorar errores de acceso a storage
  }
}

function cleanupLegacyStorageKeys() {
  try {
    for (const key of LEGACY_SESSION_KEYS) {
      localStorage.removeItem(key)
      sessionStorage.removeItem(key)
    }
  } catch {
    // Ignorar errores de acceso a storage
  }
}

function clearLocalSessionData() {
  try {
    localStorage.removeItem(SESSION_INDICATOR_KEY)
    cleanupLegacyStorageKeys()

    sessionStorage.removeItem(ADMISSION_DRAFT_KEY)
    sessionStorage.removeItem(ADMISSION_ACTIVE_TURNO_KEY)
    localStorage.removeItem(ADMISSION_DRAFT_KEY)
    localStorage.removeItem(ADMISSION_ACTIVE_TURNO_KEY)

    removePrefixedKeys(sessionStorage, ADMISSION_PRINTED_LABELS_PREFIX)
    removePrefixedKeys(localStorage, ADMISSION_PRINTED_LABELS_PREFIX)

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(ADMISSION_STATE_CHANGED_EVENT))
    }
  } catch (e) {
    console.warn('Error al limpiar almacenamiento local:', e)
  }
}

export const AuthContext = createContext({
  isLogged: false,
  isAuthLoading: true,
  userData: null,
  login: async () => {},
  logout: async () => {}
})

export const AuthContextProvider = ({ children }) => {
  const [userData, setUserData] = useState(null)
  const [isLogged, setIsLogged] = useState(false)
  const [isAuthLoading, setIsAuthLoading] = useState(true)

  const syncSessionFromBackend = useCallback(async () => {
    const res = await fetchCurrentSessionApi()
    if (res && !res.unauthenticated && res.user) {
      setUserData(res.user)
      setIsLogged(true)
      try {
        cleanupLegacyStorageKeys()
        localStorage.setItem(SESSION_INDICATOR_KEY, '1')
      } catch (e) {
        console.warn('No se pudo actualizar el indicador de sesión UI:', e)
      }
      return res.user
    }

    if (res?.unauthenticated) {
      setUserData(null)
      setIsLogged(false)
      clearLocalSessionData()
      return null
    }

    // Fallo de red transitorio: no asumir sesión autenticada en memoria
    setUserData(null)
    setIsLogged(false)
    return null
  }, [])

  // Consultar siempre GET /auth/session/ al montar para rehidratar userData en memoria
  useEffect(() => {
    let isMounted = true
    cleanupLegacyStorageKeys()

    syncSessionFromBackend()
      .catch(() => {
        if (!isMounted) return
        setUserData(null)
        setIsLogged(false)
      })
      .finally(() => {
        if (isMounted) {
          setIsAuthLoading(false)
        }
      })

    return () => {
      isMounted = false
    }
  }, [syncSessionFromBackend])

  useEffect(() => {
    const handleUnauthorized = () => {
      setUserData(null)
      setIsLogged(false)
      setIsAuthLoading(false)
      clearLocalSessionData()
    }

    const handleStorageChange = (event) => {
      if (event.key !== SESSION_INDICATOR_KEY && event.key !== null) return

      if (!event.newValue) {
        setUserData(null)
        setIsLogged(false)
        clearLocalSessionData()
        return
      }

      if (event.newValue === '1') {
        syncSessionFromBackend().catch(() => {
          setUserData(null)
          setIsLogged(false)
        })
      }
    }

    window.addEventListener('auth:unauthorized', handleUnauthorized)
    window.addEventListener('storage', handleStorageChange)
    return () => {
      window.removeEventListener('auth:unauthorized', handleUnauthorized)
      window.removeEventListener('storage', handleStorageChange)
    }
  }, [syncSessionFromBackend])

  const login = useCallback(async (email, password) => {
    const res = await loginApi(email, password)
    setUserData(res.user)
    setIsLogged(true)
    setIsAuthLoading(false)
    try {
      cleanupLegacyStorageKeys()
      localStorage.setItem(SESSION_INDICATOR_KEY, '1')
    } catch (e) {
      console.warn('No se pudo guardar el indicador de sesión UI:', e)
    }
    return res.user
  }, [])

  const logout = useCallback(async () => {
    let blockedByActiveAttention = false
    try {
      await logoutApi()
    } catch (error) {
      if (error?.data?.error === 'PACIENTE_EN_ATENCION') {
        blockedByActiveAttention = true
      }
      throw error
    } finally {
      if (!blockedByActiveAttention) {
        setUserData(null)
        setIsLogged(false)
        setIsAuthLoading(false)
        clearLocalSessionData()
      }
    }
  }, [])

  return (
    <AuthContext.Provider
      value={{
        isLogged,
        isAuthLoading,
        userData,
        login,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
