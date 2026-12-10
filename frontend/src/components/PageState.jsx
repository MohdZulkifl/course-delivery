export function PageHeading({ eyebrow, title, description, action }) {
  return (
    <div className="page-heading app-page-heading">
      <div>
        {eyebrow && <p className="form-eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="page-heading-action">{action}</div>}
    </div>
  )
}

export function Notice({ children, tone = 'error', onClose }) {
  if (!children) return null
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
      {onClose && <button type="button" className="icon-button" onClick={onClose} aria-label="Dismiss message">×</button>}
    </div>
  )
}

export function LoadingState({ label = 'Loading your workspace…' }) {
  return <div className="loading-state" role="status"><span className="button-spinner" />{label}</div>
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty-state">
      <span className="empty-state-mark" aria-hidden="true">✳</span>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function ProgressBar({ value = 0, label = 'Progress' }) {
  const percentage = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div className="progress-wrap">
      <div className="progress-track" role="progressbar" aria-label={label} aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${percentage}%` }} />
      </div>
      <span className="progress-value">{percentage}%</span>
    </div>
  )
}

export const errorMessage = (error, fallback = 'Something went wrong. Please try again.') =>
  error.response?.data?.error || fallback

export const formatDate = (value, options = { dateStyle: 'medium' }) =>
  value ? new Intl.DateTimeFormat(undefined, options).format(new Date(value)) : '—'
