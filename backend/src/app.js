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

app.use(cors({ origin: process.env.CLIENT_ORIGIN }))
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
