import express from 'express'
import cors from 'cors'
import healthRouter from './routes/health.js'
import authRouter from './routes/auth.js'
import coursesRouter from './routes/courses.js'
import lessonsRouter from './routes/lessons.js'
import enrollmentsRouter from './routes/enrollments.js'
import progressRouter from './routes/progess.js'
import lookupRouter from './routes/lookup.js'
import dashboardRouter from './routes/dashboard.js'
import activityRouter from './routes/activity.js'
import alertsRouter from './routes/alerts.js'

const app = express()

const allowedOrigins = new Set([
  'https://course-delivery-project.vercel.app',
  ...(process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean),
])

app.use(cors({
  origin: (origin, callback) => {
    // Requests without an Origin header (for example, health checks) are not browser CORS requests.
    callback(null, !origin || allowedOrigins.has(origin.replace(/\/$/, '')))
  },
}))
app.use(express.json())
app.use('/api/health', healthRouter)
app.use('/api/auth', authRouter)
app.use('/api/courses', coursesRouter)
app.use('/api/courses/:courseId/lessons', lessonsRouter)
app.use('/api/courses/:courseId/activity', activityRouter)
app.use('/api/enrollments', enrollmentsRouter)
app.use('/api/enrollments', progressRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/alerts', alertsRouter)
app.use('/api', lookupRouter)

export default app
