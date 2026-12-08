import { Navigate } from 'react-router-dom'
import useAuth from '../context/useAuth.js'

export default function PublicRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="route-loading" role="status">Checking your session…</div>
  if (user) return <Navigate to="/app" replace />
  return children
}
