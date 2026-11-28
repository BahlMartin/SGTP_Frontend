import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext'
import { fetchBoxesApi, updateBoxStateApi, tomarBoxApi } from '../services/boxService'
import useWebSocket from '../hooks/useWebSocket'

const PUBLIC_SILENT_BOX_PREFIXES = ['/totem', '/kiosco', '/mi-turno', '/monitor']

function isPublicSilentRoute(pathname = '') {
  const normalized = String(pathname || '').toLowerCase()
  return PUBLIC_SILENT_BOX_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  )
}

function BoxWebSocketSync({ onRefresh }) {
  useWebSocket('boxes', {
    onMessage: useCallback(
      (msg) => {
        const evt = msg?.event || msg?.action
        if (['BOX_ATTENDING', 'BOX_UPDATED', 'UPDATE_BOX'].includes(evt)) {
          onRefresh()
        }
      },
      [onRefresh]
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
  refreshBoxes: async () => {}
})

export const BoxContextProvider = ({ children }) => {
  const { isLogged } = useAuth()
  const { pathname } = useLocation()
  const isPublicRoute = isPublicSilentRoute(pathname)
  const [boxes, setBoxes] = useState([])
  const [boxesLoading, setBoxesLoading] = useState(false)
  const [boxesError, setBoxesError] = useState('')
  const [currentBoxNumber, setCurrentBoxNumber] = useState(1)

  const refreshBoxes = useCallback(async () => {
    setBoxesLoading(true)
    setBoxesError('')
    try {
      const data = await fetchBoxesApi()
      setBoxes(data)
    } catch (error) {
      console.error('Error fetching boxes:', error)
      setBoxesError(error.message || 'No se pudo cargar la lista de boxes.')
    } finally {
      setBoxesLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isLogged && !isPublicRoute) {
      refreshBoxes()
    } else {
      setBoxes([])
      setBoxesError('')
      setBoxesLoading(false)
    }
  }, [isLogged, isPublicRoute, refreshBoxes])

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
        refreshBoxes
      }}
    >
      {isLogged && !isPublicRoute && <BoxWebSocketSync onRefresh={refreshBoxes} />}
      {children}
    </BoxContext.Provider>
  )
}

export const useBox = () => useContext(BoxContext)
