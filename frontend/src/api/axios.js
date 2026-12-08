import axios from 'axios'

const apiUrl = import.meta.env.VITE_API_URL
if (!apiUrl) throw new Error('VITE_API_URL is not set. Configure it in frontend/.env.local.')

const api = axios.create({
  baseURL: apiUrl.replace(/\/$/, ''),
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

export default api
