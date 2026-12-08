import { Link } from 'react-router-dom'
import useAuth from '../context/useAuth.js'

export default function Home() {
  const { user } = useAuth()

  return (
    <main className="home-page">
      <section className="welcome-panel">
        <p className="form-eyebrow">YOUR LEARNING SPACE</p>
        <h1>Good to have you here, {user?.name?.split(' ')[0]}.</h1>
        <p>{user?.role === 'instructor'
          ? 'Your instructor account is ready. Course creation and learner management will be available here as those features come online.'
          : 'Your learner account is ready. Course discovery and learning progress will show up here as those features come online.'}</p>
        <div className="welcome-meta"><span className="avatar-large">{user?.name?.[0]?.toUpperCase() || 'U'}</span><div><strong>{user?.name}</strong><span>{user?.email}</span></div><span className="role-pill">{user?.role}</span></div>
      </section>
      <aside className="home-side-card"><span className="side-card-icon">↗</span><p className="form-eyebrow">ALL SYSTEMS</p><h2>Need a connection check?</h2><p>View the current API and database status.</p><Link to="/health" className="text-link">Open system status <span aria-hidden="true">→</span></Link></aside>
    </main>
  )
}
