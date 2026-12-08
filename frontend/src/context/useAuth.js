import { useContext } from 'react'
import AuthContext from './AuthContextState.js'

export default function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
