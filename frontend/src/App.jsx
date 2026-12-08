import { useEffect, useState } from 'react'
import './App.css'

const apiUrl = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '')

function App() {
  const [health, setHealth] = useState({ loading: true, api: 'checking', db: 'checking' })

  useEffect(() => {
    fetch(`${apiUrl}/api/health`)
      .then(async (response) => {
        const data = await response.json()
        setHealth({ loading: false, api: response.ok ? 'connected' : 'error', db: data.db || 'error' })
      })
      .catch(() => setHealth({ loading: false, api: 'error', db: 'unavailable' }))
  }, [])

  return (
    <main className="status-card">
      <p className="eyebrow">Course Delivery & Enrollment</p>
      <h1>Project health</h1>
      <p className="intro">The starter app is ready to connect to its backend.</p>
      <dl>
        <div><dt>API</dt><dd className={health.api}>{health.api}</dd></div>
        <div><dt>Database</dt><dd className={health.db}>{health.db}</dd></div>
      </dl>
      {health.loading && <p className="hint">Checking {apiUrl}�</p>}
    </main>
  )
}

export default App
