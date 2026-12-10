import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth.js'
import { getAlertCount } from '../api/courseApi.js'

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [alertCount, setAlertCount] = useState(0)
  const instructor = user?.role === 'instructor'

  useEffect(() => {
    if (!instructor) return undefined
    let active = true
    const refresh = () => getAlertCount().then((value) => {
      if (active) setAlertCount(Number(value.count ?? value.total ?? 0))
    }).catch(() => {})
    refresh()
    const timer = window.setInterval(refresh, 60000)
    return () => { active = false; window.clearInterval(timer) }
  }, [instructor, location.pathname])

  async function handleLogout() {
    try { await logout() } catch { /* Session is cleared locally by AuthContext. */ }
    navigate('/login', { replace: true })
  }

  const links = instructor
    ? [['/app', 'Dashboard'], ['/app/courses', 'Courses'], ['/app/people', 'People'], ['/app/alerts', 'Alerts']]
    : [['/app', 'Dashboard'], ['/app/courses', 'Catalogue'], ['/app/my-learning', 'My learning']]

  return <header className="site-header">
    <Link className="brand" to={user ? '/app' : '/login'} aria-label="Course Delivery & Enrollment home">
      <span className="brand-mark" aria-hidden="true">CD</span><span>Course Delivery &amp; Enrollment</span>
    </Link>
    <nav className="header-nav" aria-label="Main navigation">
      {user && <div className="primary-nav">{links.map(([to, label]) => <NavLink end={to === '/app'} key={to} to={to} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
        {label}{label === 'Alerts' && alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
      </NavLink>)}</div>}
      <NavLink to="/health" className={({ isActive }) => `nav-link health-nav${isActive ? ' active' : ''}`}>System status</NavLink>
      {user ? <div className="account-actions"><span className="user-chip"><span className="avatar-dot">{user.name?.[0]?.toUpperCase() || 'U'}</span><span>{user.name}</span><small>{user.role}</small></span><button className="nav-button" type="button" onClick={handleLogout}>Log out</button></div> : <div className="account-actions"><NavLink to="/login" className="nav-link">Log in</NavLink><Link className="nav-cta" to="/signup">Create account</Link></div>}
    </nav>
  </header>
}
