import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { dismissAlert, getAlerts } from '../api/courseApi.js'
import { EmptyState, LoadingState, Notice, PageHeading, errorMessage, formatDate } from '../components/PageState.jsx'

export default function Alerts() {
  const [items, setItems] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState('')
  const load = useCallback(() => getAlerts({ page: 1, page_size: 100 }).then((r) => setItems(r.data || [])), [])
  useEffect(() => { load().catch((e) => setError(errorMessage(e, 'Alerts could not be loaded.'))).finally(() => setLoading(false)) }, [load])
  async function dismiss(id) { setBusy(id); setError(''); try { await dismissAlert(id); await load() } catch (e) { setError(errorMessage(e, 'Alert could not be dismissed.')) } finally { setBusy('') } }
  return <main className="app-page"><PageHeading eyebrow="LEARNER SUPPORT" title="Inactivity alerts" description="Learners whose course progress has been quiet for more than fourteen days." action={<span className="alert-total">{items.length} open</span>} />{error && <Notice>{error}</Notice>}{loading ? <LoadingState label="Checking learner activity…" /> : items.length ? <section className="alert-list">{items.map((item) => <article className="alert-card" key={item.enrollment_id}><div className="alert-signal">{item.days_quiet}<small>days quiet</small></div><div className="alert-info"><p className="form-eyebrow">{item.course_title}</p><h2>{item.learner_name}</h2><a href={`mailto:${item.learner_email}`}>{item.learner_email}</a><p>{item.lessons_completed} of {item.lessons_total} lessons completed · Last progress {formatDate(item.last_progress_at, { dateStyle: 'medium' })}</p></div><div className="alert-actions"><Link className="button-secondary" to={`/app/courses/${item.course_id}`}>View course</Link><button className="button-primary" disabled={busy === item.enrollment_id} onClick={() => dismiss(item.enrollment_id)}>{busy === item.enrollment_id ? 'Dismissing…' : 'Dismiss alert'}</button></div></article>)}</section> : <EmptyState title="No learners need a nudge">New alerts appear here when an in progress learner has been inactive for over fourteen days.</EmptyState>}</main>
}
