import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth.js'
import DemoAccounts from '../components/DemoAccounts.jsx'

function getErrorMessage(error) {
  if (error.response?.status === 429) return 'Too many attempts. Please wait a few minutes and try again.'
  return error.response?.data?.error || 'We could not sign you in. Check your connection and try again.'
}

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function useDemoAccount(account) {
    setEmail(account.email)
    setPassword(account.password)
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await login({ email: email.trim(), password })
      navigate(location.state?.from?.pathname || '/app', { replace: true })
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-story" aria-label="About Courseflow">
        <div className="story-topline"><span className="story-dot" /> LEARNING THAT MOVES WITH YOU</div>
        <div className="story-copy">
          <p className="story-kicker">A clearer way to grow</p>
          <h1>Make room for<br /><em>what’s next.</em></h1>
          <p>One calm place to build skills, follow your progress, and keep good learning moving.</p>
        </div>
        <div className="story-note"><span className="note-mark">“</span><span>Small steps add up to<br />meaningful progress.</span><span className="note-line" /></div>
        <div className="story-index">01 <span /> 03</div>
      </section>

      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="form-heading">
            <p className="form-eyebrow">WELCOME BACK</p>
            <h2>Sign in to continue</h2>
            <p className="form-subtitle">Pick up where your learning left off.</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field-label" htmlFor="login-email">Email address</label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />

            <div className="field-heading">
              <label className="field-label" htmlFor="login-password">Password</label>
            </div>
            <div className="password-field">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button className="show-password" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="submit-button" type="submit" disabled={submitting}>
              {submitting ? <><span className="button-spinner" /> Signing in…</> : <>Sign in <span aria-hidden="true">→</span></>}
            </button>
          </form>

          <p className="switch-auth">New here? <Link to="/signup">Create an account</Link></p>
          <p className="form-footnote">By continuing, you agree to use your account responsibly.</p>
        </div>

        <DemoAccounts onUseAccount={useDemoAccount} />
      </section>
    </main>
  )
}
