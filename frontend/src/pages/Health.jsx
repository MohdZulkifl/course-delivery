import { useEffect, useState } from 'react'
import api from '../api/axios.js'

export default function Health() {
  const [health, setHealth] = useState({ loading: true, api: 'checking', db: 'checking' })

  useEffect(() => {
    let active = true
    api.get('/api/health')
      .then(({ data }) => {
        if (active) setHealth({ loading: false, api: 'connected', db: data.db || 'error' })
      })
      .catch(() => {
        if (active) setHealth({ loading: false, api: 'error', db: 'unavailable' })
      })
    return () => { active = false }
  }, [])

  return (
    <main className="health-page">
      <div className="page-heading">
        <p className="form-eyebrow">SERVICE STATUS</p>
        <h1>System health</h1>
        <p>Connection status for the Course Delivery &amp; Enrollment API and database.</p>
      </div>
      <section className="health-card" aria-live="polite">
        <div className="health-row"><div><span className={`health-indicator ${health.api}`} /><div><h2>API</h2><p>Course Delivery &amp; Enrollment backend</p></div></div><strong className={`health-state ${health.api}`}>{health.api}</strong></div>
        <div className="health-row"><div><span className={`health-indicator ${health.db}`} /><div><h2>Database</h2><p>PostgreSQL connection</p></div></div><strong className={`health-state ${health.db}`}>{health.db}</strong></div>
        {health.loading && <p className="health-hint">Checking the service…</p>}
      </section>
    </main>
  )
}
