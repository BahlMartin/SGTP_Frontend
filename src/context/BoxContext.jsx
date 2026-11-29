import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext'
import { fetchBoxesApi, updateBoxStateApi, tomarBoxApi } from '../services/boxService'
import useWebSocket from '../hooks/useWebSocket'

const PUBLIC_SILENT_BOX_PREFIXES = ['/totem', '/kiosco', '/mi-turno', '/monitor']
const ALLOWED_BOX_ROLES = new Set(['Box', 'Jefa', 'Admin'])

function isPublicSilentRoute(pathname = '') {
  const normalized = String(pathname || '').toLowerCase()
  return PUBLIC_SILENT_BOX_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  )
}

function BoxWebSocketSync({ onRefresh, onMessage }) {
  useWebSocket('boxes', {
    onMessage: useCallback(
      (msg) => {
        const evt = msg?.event || msg?.action
        if (['BOX_ATTENDING', 'BOX_UPDATED', 'UPDATE_BOX'].includes(evt)) {
          onRefresh()
        }
        onMessage?.(msg)
      },
      [onRefresh, onMessage]
    )
  })
  return null
}

export const BoxContext = createContext({
  boxes: [],
  boxesLoading: false,
  boxesError: '',
  currentBoxNumber: 1,
  setCurrentBoxNumber: () => {},
  changeBoxStatus: async () => {},
  tomarBox: async () => {},
  refreshBoxes: async () => {},
  subscribeBoxMessages: () => () => {}
})

export const BoxContextProvider = ({ children }) => {
  const { isLogged, userData } = useAuth()
  const { pathname } = useLocation()
  const isPublicRoute = isPublicSilentRoute(pathname)
  const canAccessBoxes = Boolean(
    isLogged && !isPublicRoute && ALLOWED_BOX_ROLES.has(userData?.rol)
  )
  const [boxes, setBoxes] = useState([])
  const [boxesLoading, setBoxesLoading] = useState(false)
  const [boxesError, setBoxesError] = useState('')
  const [currentBoxNumber, setCurrentBoxNumber] = useState(1)
  const boxSubscribersRef = useRef(new Set())

  const subscribeBoxMessages = useCallback((listener) => {
    if (typeof listener !== 'function') return () => {}
    boxSubscribersRef.current.add(listener)
    return () => {
      boxSubscribersRef.current.delete(listener)
    }
  }, [])

  const notifyBoxSubscribers = useCallback((msg) => {
    boxSubscribersRef.current.forEach((listener) => {
      try {
        listener(msg)
      } catch (err) {
        console.error('Error en suscriptor WS de boxes:', err)
      }
    })
  }, [])

  const refreshBoxes = useCallback(async () => {
    if (!canAccessBoxes) {
      setBoxes([])
      setBoxesError('')
      setBoxesLoading(false)
      return []
    }
    setBoxesLoading(true)
    setBoxesError('')
    try {
      const data = await fetchBoxesApi()
      setBoxes(data)
      return data
    } catch (error) {
      console.error('Error fetching boxes:', error)
      setBoxesError(error.message || 'No se pudo cargar la lista de boxes.')
      return []
    } finally {
      setBoxesLoading(false)
    }
  }, [canAccessBoxes])

  useEffect(() => {
    if (canAccessBoxes) {
      refreshBoxes()
    } else {
      setBoxes([])
      setBoxesError('')
      setBoxesLoading(false)
    }
  }, [canAccessBoxes, refreshBoxes])

  const changeBoxStatus = useCallback(async (boxNumero, nuevoEstado) => {
    try {
      const updatedBox = await updateBoxStateApi(boxNumero, nuevoEstado)
      setBoxes((previousBoxes) => {
        const matchingBoxIndex = previousBoxes.findIndex(
          (currentBox) => Number(currentBox.numero) === Number(boxNumero)
        )
        if (matchingBoxIndex < 0) return [...previousBoxes, updatedBox]

        return previousBoxes.map((currentBox, index) =>
          index === matchingBoxIndex ? { ...currentBox, ...updatedBox } : currentBox
        )
      })
      return updatedBox
    } catch (error) {
      console.error('Error updating box status:', error)
      throw error
    }
  }, [])

  const tomarBox = useCallback(async (boxNumero) => {
    try {
      const updatedBox = await tomarBoxApi(boxNumero)
      await refreshBoxes()
      return updatedBox
    } catch (error) {
      console.error('Error al tomar box:', error)
      throw error
    }
  }, [refreshBoxes])

  return (
    <BoxContext.Provider
      value={{
        boxes,
        boxesLoading,
        boxesError,
        currentBoxNumber,
        setCurrentBoxNumber,
        changeBoxStatus,
        tomarBox,
        refreshBoxes,
        subscribeBoxMessages
      }}
    >
      {canAccessBoxes && (
        <BoxWebSocketSync onRefresh={refreshBoxes} onMessage={notifyBoxSubscribers} />
      )}
      {children}
    </BoxContext.Provider>
  )
}

export const useBox = () => useContext(BoxContext)
