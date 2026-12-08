import { useEffect, useRef, useState } from 'react'
import AuthContext from './AuthContextState.js'
import {
  clearStoredToken,
  getCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
} from '../api/authApi.js'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('token')))
  const bootstrapRequest = useRef(null)

  useEffect(() => {
    if (!localStorage.getItem('token')) {
      return undefined
    }

    if (!bootstrapRequest.current) {
      bootstrapRequest.current = getCurrentUser()
        .catch(() => {
          clearStoredToken()
          return null
        })
    }

    let active = true
    bootstrapRequest.current.then((currentUser) => {
      if (!active) return
      setUser(currentUser)
      setLoading(false)
    })

    return () => { active = false }
  }, [])

  async function login(credentials) {
    const data = await loginUser(credentials)
    setUser(data.user)
    return data.user
  }

  async function register(credentials) {
    const data = await registerUser(credentials)
    setUser(data.user)
    return data.user
  }

  async function logout() {
    try {
      await logoutUser()
    } finally {
      setUser(null)
    }
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  )
}
