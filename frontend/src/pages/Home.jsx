import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import useAuth from '../context/useAuth.js'
import { getCourses, getDashboard, getMyEnrollments } from '../api/courseApi.js'
import { EmptyState, LoadingState, Notice, PageHeading, ProgressBar, errorMessage, formatDate } from '../components/PageState.jsx'

function StatCard({ label, value, detail, icon, accent = '' }) {
  return <article className={`stat-card ${accent}`}><span className="stat-icon">{icon}</span><div><p>{label}</p><strong>{value}</strong><small>{detail}</small></div></article>
}

function InstructorDashboard() {
  const [dashboard, setDashboard] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    getDashboard({ course_limit: 6 })
      .then((result) => { if (active) setDashboard(result) })
      .catch((requestError) => { if (active) setError(errorMessage(requestError, 'Dashboard data could not be loaded.')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  if (loading) return <LoadingState label="Loading your dashboard…" />
  if (error) return <Notice>{error}</Notice>
  const headline = dashboard?.headline || {}
  const weekly = dashboard?.completions_by_week || []
  const maxWeekly = Math.max(1, ...weekly.map((week) => Number(week.completions)))
  const states = dashboard?.enrollments_by_state || {}
  const courseRows = dashboard?.enrollments_by_course?.data || []

  return (
    <>
      <PageHeading eyebrow="INSTRUCTOR OVERVIEW" title="Your learning space" description="A clear view of courses, learners, and momentum across your programme." action={<Link className="button-primary" to="/app/courses?create=1">＋ New course</Link>} />
      <section className="stats-grid" aria-label="Course and learner summary">
        <StatCard label="Active learners" value={headline.total_learners ?? '—'} detail="Learner accounts" icon="◉" />
        <StatCard label="Published courses" value={headline.published_courses ?? '—'} detail="Available to learners" icon="▤" accent="stat-card-sage" />
        <StatCard label="Completions this month" value={headline.completions_this_month ?? '—'} detail="Course milestones reached" icon="✓" accent="stat-card-sand" />
        <StatCard label="In progress" value={headline.learners_in_progress ?? '—'} detail={`${headline.in_progress_enrollments ?? 0} active enrollments`} icon="◷" accent="stat-card-lilac" />
      </section>

      <section className="dashboard-grid">
        <article className="surface-card chart-card">
          <div className="section-title-row"><div><p className="form-eyebrow">LAST EIGHT WEEKS</p><h2>Completion rhythm</h2></div><span className="quiet-label">Courses completed</span></div>
          <div className="weekly-chart" role="img" aria-label="Course completions over the last eight weeks">
            {weekly.map((week) => <div className="week-column" key={week.week_start} title={`${week.completions} completions`}><span className="week-count">{week.completions}</span><div className="week-bar-wrap"><span className="week-bar" style={{ height: `${Math.max(4, (Number(week.completions) / maxWeekly) * 100)}%` }} /></div><small>{new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${week.week_start}T00:00:00Z`))}</small></div>)}
          </div>
        </article>
        <article className="surface-card state-card">
          <div className="section-title-row"><div><p className="form-eyebrow">LEARNER MOMENTUM</p><h2>Enrollment states</h2></div><span className="state-total">{states.total ?? 0}<small> total</small></span></div>
          {[['not_started', 'Not started', 'state-clay'], ['in_progress', 'In progress', 'state-green'], ['completed', 'Completed', 'state-gold']].map(([key, label, color]) => {
            const value = Number(states[key] || 0)
            const pct = states.total ? Math.round((value / states.total) * 100) : 0
            return <div className="state-row" key={key}><div className="state-row-top"><span><i className={color} />{label}</span><strong>{value}</strong></div><div className="state-track"><span className={color} style={{ width: `${pct}%` }} /></div></div>
          })}
        </article>
      </section>

      <section className="surface-card table-card">
        <div className="section-title-row"><div><p className="form-eyebrow">COURSE ACTIVITY</p><h2>Courses learners are moving through</h2></div><Link className="text-link" to="/app/courses">View all courses →</Link></div>
        {courseRows.length ? <div className="course-summary-list">{courseRows.map((course) => <Link className="course-summary-row" to={`/app/courses/${course.course_id}`} key={course.course_id}><span className="course-summary-title"><strong>{course.title}</strong><small>{course.total} learners enrolled</small></span><span className="mini-state-count"><i className="state-clay" />{course.not_started}</span><span className="mini-state-count"><i className="state-green" />{course.in_progress}</span><span className="mini-state-count"><i className="state-gold" />{course.completed}</span><span className={`status-pill status-${course.status}`}>{course.status.replace('_', ' ')}</span><span className="row-arrow">↗</span></Link>)}</div> : <EmptyState title="No course activity yet">Create a course and invite learners to begin.</EmptyState>}
      </section>
      <p className="generated-note">Updated {formatDate(dashboard?.generated_at, { dateStyle: 'medium', timeStyle: 'short' })}</p>
    </>
  )
}

function LearnerDashboard() {
  const [enrollments, setEnrollments] = useState([])
  const [courses, setCourses] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    Promise.all([getMyEnrollments(), getCourses({ page: 1, page_size: 4, sort: 'created', order: 'desc' })])
      .then(([mine, catalogue]) => {
        if (!active) return
        setEnrollments(mine.data || [])
        setCourses(catalogue.data || [])
      })
      .catch((requestError) => { if (active) setError(errorMessage(requestError, 'Your learning overview could not be loaded.')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const summary = useMemo(() => ({
    inProgress: enrollments.filter((item) => item.status === 'in_progress').length,
    completed: enrollments.filter((item) => item.status === 'completed').length,
    notStarted: enrollments.filter((item) => item.status === 'not_started').length,
  }), [enrollments])
  if (loading) return <LoadingState label="Loading your learning overview…" />

  return <>
    <PageHeading eyebrow="YOUR LEARNING OVERVIEW" title="Keep your momentum" description="Pick up where you left off or find something useful to learn next." action={<Link className="button-primary" to="/app/courses">Explore courses <span>→</span></Link>} />
    {error && <Notice>{error}</Notice>}
    <section className="stats-grid learner-stats">
      <StatCard label="In progress" value={summary.inProgress} detail="Ready when you are" icon="◷" accent="stat-card-sage" />
      <StatCard label="Completed" value={summary.completed} detail="Learning milestones" icon="✓" accent="stat-card-sand" />
      <StatCard label="Not started" value={summary.notStarted} detail="Courses on your list" icon="▤" />
      <StatCard label="My courses" value={enrollments.length} detail="Including archived history" icon="◉" accent="stat-card-lilac" />
    </section>
    <section className="surface-card table-card">
      <div className="section-title-row"><div><p className="form-eyebrow">PICK UP WHERE YOU LEFT OFF</p><h2>My learning</h2></div><Link className="text-link" to="/app/my-learning">See all courses →</Link></div>
      {enrollments.length ? <div className="learning-grid">{enrollments.slice(0, 3).map((item) => {
        const pct = item.lessons_total ? Math.round((100 * item.lessons_completed) / item.lessons_total) : 0
        return <Link className="learning-card" to={`/app/courses/${item.course_id}`} key={item.enrollment_id}><div className="learning-card-top"><span className="category-label">{item.category_name}</span><span className={`status-pill status-${item.status}`}>{item.status.replace('_', ' ')}</span></div><h3>{item.course_title}</h3><p>{item.lessons_completed} of {item.lessons_total} lessons completed</p><ProgressBar value={pct} /></Link>
      })}</div> : <EmptyState title="Your first course is waiting">Browse the catalogue and enrol in a course to start learning.</EmptyState>}
    </section>
    <section className="surface-card table-card recommendation-card"><div className="section-title-row"><div><p className="form-eyebrow">FRESH FROM THE CATALOGUE</p><h2>Explore next</h2></div><Link className="text-link" to="/app/courses">Browse all →</Link></div><div className="learning-grid">{courses.slice(0, 3).map((course) => <Link className="learning-card" to={`/app/courses/${course.id}`} key={course.id}><span className="category-label">{course.category_name}</span><h3>{course.title}</h3><p>{course.lesson_count} lessons · {course.instructor_name}</p></Link>)}</div></section>
  </>
}

export default function Home() {
  const { user } = useAuth()
  return <main className="app-page">{user?.role === 'instructor' ? <InstructorDashboard /> : <LearnerDashboard />}</main>
}
