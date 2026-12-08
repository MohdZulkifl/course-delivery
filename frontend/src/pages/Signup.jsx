import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth.js'

function getErrorMessage(error) {
  if (error.response?.status === 429) return 'Too many attempts. Please wait a few minutes and try again.'
  return error.response?.data?.error || 'We could not create your account. Please try again.'
}

export default function Signup() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '', role: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function update(field) {
    return (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (form.password !== form.confirmPassword) {
      setError('Those passwords do not match yet.')
      return
    }
    if (new TextEncoder().encode(form.password).length > 72) {
      setError('Password must be no more than 72 bytes.')
      return
    }

    setSubmitting(true)
    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
      })
      navigate('/app', { replace: true })
    } catch (requestError) {
      setError(getErrorMessage(requestError))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-layout signup-layout">
      <section className="auth-story" aria-label="About Courseflow">
        <div className="story-topline"><span className="story-dot" /> YOUR NEXT CHAPTER STARTS HERE</div>
        <div className="story-copy">
          <p className="story-kicker">Build a learning habit</p>
          <h1>Curiosity looks<br /><em>good on you.</em></h1>
          <p>Join a thoughtful learning space designed to help you keep showing up and moving forward.</p>
        </div>
        <div className="story-note"><span className="note-mark">✳</span><span>Start with one course.<br />See where it takes you.</span><span className="note-line" /></div>
        <div className="story-index">02 <span /> 03</div>
      </section>

      <section className="auth-panel">
        <div className="auth-form-wrap signup-form-wrap">
          <div className="form-heading">
            <p className="form-eyebrow">GET STARTED</p>
            <h2>Create your account</h2>
            <p className="form-subtitle">A few details, then you’re on your way.</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field-label" htmlFor="signup-name">Full name</label>
            <input id="signup-name" type="text" autoComplete="name" placeholder="Your name" value={form.name} onChange={update('name')} required maxLength={120} />

            <label className="field-label" htmlFor="signup-email">Email address</label>
            <input id="signup-email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={update('email')} required />

            <label className="field-label" htmlFor="signup-role">Account type</label>
            <select id="signup-role" value={form.role} onChange={update('role')} required>
              <option value="" disabled>Select your account type</option>
              <option value="learner">Learner</option>
              <option value="instructor">Instructor</option>
            </select>

            <label className="field-label" htmlFor="signup-password">Password</label>
            <div className="password-field">
              <input id="signup-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="At least 8 characters" value={form.password} onChange={update('password')} required minLength={8} />
              <button className="show-password" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
            </div>

            <label className="field-label" htmlFor="signup-confirm">Confirm password</label>
            <input id="signup-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Type it again" value={form.confirmPassword} onChange={update('confirmPassword')} required minLength={8} />

            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="submit-button" type="submit" disabled={submitting}>
              {submitting ? <><span className="button-spinner" /> Creating account…</> : <>Create account <span aria-hidden="true">→</span></>}
            </button>
          </form>

          <p className="switch-auth">Already have an account? <Link to="/login">Sign in</Link></p>
          <p className="form-footnote">Choose the account type that fits you.</p>
        </div>
      </section>
    </main>
  )
}
