import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMyEnrollments } from '../api/courseApi.js'
import { EmptyState, LoadingState, Notice, PageHeading, ProgressBar, errorMessage, formatDate } from '../components/PageState.jsx'

export default function MyLearning() {
  const [items, setItems] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('')
  useEffect(() => { getMyEnrollments().then((r) => setItems(r.data || [])).catch((e) => setError(errorMessage(e, 'Your courses could not be loaded.'))).finally(() => setLoading(false)) }, [])
  return <main className="app-page"><PageHeading eyebrow="YOUR LEARNING" title="My learning" description="Your progress and enrollment history, all in one place." action={<Link className="button-primary" to="/app/courses">Explore courses</Link>} />{error && <Notice>{error}</Notice>}{loading ? <LoadingState label="Loading your courses…" /> : items.length ? <div className="learning-grid learning-grid-wide">{items.map((item) => { const pct = item.lessons_total ? 100 * item.lessons_completed / item.lessons_total : 0; return <Link className="learning-card" to={`/app/courses/${item.course_id}`} key={item.enrollment_id}><div className="learning-card-top"><span className="category-label">{item.category_name}</span><span className={`status-pill status-${item.status}`}>{item.status.replace('_', ' ')}</span></div><h3>{item.course_title}</h3><p>{item.lessons_completed} of {item.lessons_total} lessons completed</p><ProgressBar value={pct} /><div className="learning-foot"><span>Enrolled {formatDate(item.enrolled_at, { dateStyle: 'medium' })}</span><span>{item.course_status === 'archived' ? 'Archived course' : item.status === 'completed' ? 'Completed' : 'Continue learning'} →</span></div></Link> })}</div> : <EmptyState title="Nothing here yet">Choose a published course from the catalogue to get started.</EmptyState>}</main>
}
