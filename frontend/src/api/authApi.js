import api from './axios.js'

const TOKEN_KEY = 'token'

async function authenticate(request) {
  const { data } = await request
  localStorage.setItem(TOKEN_KEY, data.token)
  return data
}

export function registerUser(credentials) {
  return authenticate(api.post('/api/auth/register', credentials))
}

export function loginUser(credentials) {
  return authenticate(api.post('/api/auth/login', credentials))
}

export async function logoutUser() {
  try {
    await api.post('/api/auth/logout')
  } finally {
    localStorage.removeItem(TOKEN_KEY)
  }
}

export async function getCurrentUser() {
  const { data } = await api.get('/api/auth/me')
  return data.user
}

export function clearStoredToken() {
  localStorage.removeItem(TOKEN_KEY)
}
