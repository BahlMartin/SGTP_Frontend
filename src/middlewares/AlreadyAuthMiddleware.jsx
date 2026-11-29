import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getHomePathByRole } from '../utils/navigation'

export default function AlreadyAuthMiddleware() {
  const { isLogged, isAuthLoading, userData } = useAuth()

  if (isAuthLoading && typeof window !== 'undefined' && window.localStorage?.getItem('sgtp_session_active') === '1') {
    return null
  }

  if (isLogged && userData) {
    return <Navigate to={getHomePathByRole(userData.rol)} replace />
  }

  return <Outlet />
}
