import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import useAuth from '../context/useAuth.js'
import { createCourse, getCategories, getCourses, getUsers } from '../api/courseApi.js'
import { EmptyState, LoadingState, Notice, PageHeading, errorMessage } from '../components/PageState.jsx'

const initialFilters = { q: '', category_id: '', status: '', instructor_id: '', sort: 'created', order: 'desc' }

function CourseCard({ course, canManage }) {
  return <article className="catalogue-card"><Link className="catalogue-art" to={`/app/courses/${course.id}`}><span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /><span className="art-monogram">{course.title?.[0]?.toUpperCase() || 'C'}</span><span className={`status-pill status-${course.status}`}>{course.status.replace('_', ' ')}</span></Link><div className="catalogue-card-body"><div className="catalogue-meta"><span className="category-label">{course.category_name}</span><span>{course.lesson_count} lessons</span></div><Link className="catalogue-title" to={`/app/courses/${course.id}`}><h2>{course.title}</h2></Link><p className="catalogue-description">{course.description || 'A focused course to build practical skills and keep learning moving.'}</p><div className="catalogue-card-footer"><span className="instructor-byline"><i>{course.instructor_name?.[0]?.toUpperCase() || 'I'}</i>{course.instructor_name}</span>{canManage ? <span className="enrollment-count">{course.enrollment_count} learners</span> : <span className="card-arrow">↗</span>}</div></div></article>
}

function CourseForm({ categories, onCreated, onClose }) {
  const [form, setForm] = useState({ title: '', description: '', category_id: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await createCourse({ ...form, category_id: Number(form.category_id) })
      onCreated()
    } catch (requestError) {
      setError(errorMessage(requestError, 'Course could not be created.'))
    } finally { setSaving(false) }
  }
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="new-course-title"><button className="dialog-close icon-button" onClick={onClose} aria-label="Close">×</button><p className="form-eyebrow">COURSE BUILDER</p><h2 id="new-course-title">Create a course</h2><p className="dialog-intro">Start with a clear title and category. You can add lessons before publishing.</p><form className="app-form" onSubmit={submit}><label>Course title<input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={200} required placeholder="e.g. Practical data storytelling" /></label><label>Category<select value={form.category_id} onChange={(event) => setForm({ ...form, category_id: event.target.value })} required><option value="">Choose a category</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label><label>Description<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={10000} rows={4} placeholder="What will learners take away?" /></label><Notice>{error}</Notice><div className="form-actions"><button className="button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button-primary" disabled={saving || !categories.length}>{saving ? 'Creating…' : 'Create draft'}</button></div></form></section></div>
}

export default function Courses() {
  const { user } = useAuth()
  const canManage = user?.role === 'instructor'
  const [searchParams, setSearchParams] = useSearchParams()
  const [filters, setFilters] = useState(() => ({ ...initialFilters, ...Object.fromEntries([...searchParams.entries()]) }))
  const [result, setResult] = useState({ data: [], pagination: { page: 1, pageSize: 12, total: 0, totalPages: 0 } })
  const [categories, setCategories] = useState([])
  const [instructors, setInstructors] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showCreate, setShowCreate] = useState(searchParams.get('create') === '1')
  const page = Number(searchParams.get('page') || 1)
  const query = useMemo(() => Object.fromEntries([...searchParams.entries()].filter(([key]) => key !== 'create')), [searchParams])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [courses, categoryList, people] = await Promise.all([
        getCourses({ ...query, page, page_size: 12 }),
        getCategories(),
        getUsers({ role: 'instructor', page: 1, page_size: 100 }),
      ])
      setResult(courses)
      setCategories(categoryList.data || [])
      setInstructors(people.data || [])
    } catch (requestError) {
      setError(errorMessage(requestError, 'The course catalogue could not be loaded.'))
    } finally { setLoading(false) }
  }, [page, query])

  useEffect(() => { load() }, [load])

  function updateFilter(key, value) { setFilters((current) => ({ ...current, [key]: value })) }
  function submitFilters(event) {
    event.preventDefault()
    const next = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''))
    setSearchParams(next)
  }
  function changePage(nextPage) { setSearchParams({ ...query, page: String(nextPage) }) }
  function created() {
    setShowCreate(false)
    setSearchParams({ page: '1' })
  }

  return <main className="app-page">
    <PageHeading eyebrow={canManage ? 'YOUR COURSE LIBRARY' : 'COURSE CATALOGUE'} title={canManage ? 'Courses, made for progress' : 'Find your next course'} description={canManage ? 'Build thoughtful learning paths and see how learners are moving through them.' : 'Explore practical courses and choose what you want to learn next.'} action={canManage && <button className="button-primary" onClick={() => setShowCreate(true)}>＋ New course</button>} />
    <form className="filter-bar" onSubmit={submitFilters}>
      <label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search courses" value={filters.q} onChange={(event) => updateFilter('q', event.target.value)} placeholder="Search titles and descriptions" /></label>
      <select aria-label="Filter by category" value={filters.category_id} onChange={(event) => updateFilter('category_id', event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
      {canManage && <><select aria-label="Filter by status" value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select><select aria-label="Filter by instructor" value={filters.instructor_id} onChange={(event) => updateFilter('instructor_id', event.target.value)}><option value="">All instructors</option>{instructors.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></>}
      <select aria-label="Sort courses" value={filters.sort} onChange={(event) => updateFilter('sort', event.target.value)}><option value="created">Newest</option><option value="title">Title</option>{canManage && <option value="enrollments">Enrollment count</option>}</select>
      <button className="button-secondary" type="submit">Apply</button>
    </form>
    <div className="catalogue-results-heading"><span>{result.pagination.total} {result.pagination.total === 1 ? 'course' : 'courses'}</span><span>{canManage ? 'All course states' : 'Published for learners'}</span></div>
    {error && <Notice>{error}</Notice>}
    {loading ? <LoadingState label="Finding courses…" /> : result.data.length ? <div className="catalogue-grid">{result.data.map((course) => <CourseCard key={course.id} course={course} canManage={canManage} />)}</div> : <EmptyState title="No courses match those filters" action={<button className="button-quiet" onClick={() => { setFilters(initialFilters); setSearchParams({}) }}>Clear filters</button>}>Try another search or broaden your filters.</EmptyState>}
    {result.pagination.totalPages > 1 && <div className="pagination-bar"><span>Page {result.pagination.page} of {result.pagination.totalPages}</span><div><button className="button-quiet" disabled={page <= 1 || loading} onClick={() => changePage(page - 1)}>← Previous</button><button className="button-quiet" disabled={page >= result.pagination.totalPages || loading} onClick={() => changePage(page + 1)}>Next →</button></div></div>}
    {showCreate && <CourseForm categories={categories} onCreated={created} onClose={() => setShowCreate(false)} />}
  </main>
}
