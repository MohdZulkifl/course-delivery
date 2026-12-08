import { Link, NavLink, useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth.js'

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    try { await logout() } catch { /* Local token is cleared even when the API is unavailable. */ }
    navigate('/login', { replace: true })
  }

  return (
    <header className="site-header">
      <Link className="brand" to={user ? '/app' : '/login'} aria-label="Course Delivery & Enrollment home">
        <span className="brand-mark" aria-hidden="true">CD</span>
        <span>Course Delivery &amp; Enrollment</span>
      </Link>
      <nav className="header-nav" aria-label="Main navigation">
        <NavLink to="/health" className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>System status</NavLink>
        {user ? (
          <div className="account-actions">
            <span className="user-chip"><span className="avatar-dot">{user.name?.[0]?.toUpperCase() || 'U'}</span>{user.name}</span>
            <button className="nav-button" type="button" onClick={handleLogout}>Log out</button>
          </div>
        ) : (
          <div className="account-actions">
            <NavLink to="/login" className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>Log in</NavLink>
            <Link className="nav-cta" to="/signup">Create account</Link>
          </div>
        )}
      </nav>
    </header>
  )
}
