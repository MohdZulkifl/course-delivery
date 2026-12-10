import api from './axios.js'

const data = (request) => request.then((response) => response.data)

export const getCourses = (params) => data(api.get('/api/courses', { params }))
export const getCourse = (id) => data(api.get(`/api/courses/${id}`))
export const createCourse = (body) => data(api.post('/api/courses', body))
export const updateCourse = (id, body) => data(api.patch(`/api/courses/${id}`, body))
export const transitionCourse = (id, action) => data(api.post(`/api/courses/${id}/${action}`))

export const getCategories = () => data(api.get('/api/categories'))
export const createCategory = (name) => data(api.post('/api/categories', { name }))
export const getUsers = (params) => data(api.get('/api/users', { params }))
export const createInstructor = (body) => data(api.post('/api/auth/instructors', body))

export const addLesson = (courseId, body) => data(api.post(`/api/courses/${courseId}/lessons`, body))
export const editLesson = (courseId, lessonId, body) => data(api.patch(`/api/courses/${courseId}/lessons/${lessonId}`, body))
export const removeLesson = (courseId, lessonId) => data(api.delete(`/api/courses/${courseId}/lessons/${lessonId}`))
export const reorderLessons = (courseId, lessonIds) => data(api.put(`/api/courses/${courseId}/lessons/order`, { lesson_ids: lessonIds }))

export const getMyEnrollments = () => data(api.get('/api/enrollments/mine'))
export const enroll = (courseId, learnerId) => data(api.post('/api/enrollments', {
  course_id: courseId,
  ...(learnerId ? { learner_id: learnerId } : {}),
}))
export const getEnrollments = (params) => data(api.get('/api/enrollments', { params }))
export const bulkEnroll = (courseId, emails) => data(api.post('/api/enrollments/bulk', { course_id: courseId, emails }))
export const exportEnrollments = (courseId) => api.get('/api/enrollments/export', {
  params: { course_id: courseId },
  responseType: 'blob',
})

export const getProgress = (enrollmentId) => data(api.get(`/api/enrollments/${enrollmentId}/progress`))
export const completeLesson = (enrollmentId, lessonId) => data(api.post(`/api/enrollments/${enrollmentId}/lessons/${lessonId}/complete`))
export const getDashboard = (params) => data(api.get('/api/dashboard', { params }))

export const getActivity = (courseId, params) => data(api.get(`/api/courses/${courseId}/activity`, { params }))
export const postComment = (courseId, body) => data(api.post(`/api/courses/${courseId}/activity`, { body }))

export const getAlerts = (params) => data(api.get('/api/alerts', { params }))
export const getAlertCount = () => data(api.get('/api/alerts/count'))
export const dismissAlert = (enrollmentId) => data(api.post(`/api/alerts/${enrollmentId}/dismiss`))
