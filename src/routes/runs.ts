import { Hono } from 'hono'
import { db, getSessionUser } from '../lib/db'
import { executeWorkflow } from '../lib/executor'

export const runsRouter = new Hono()

function auth(c: any) {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return null
  return getSessionUser(token)
}

runsRouter.get('/', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  
  const wfId = c.req.query('workflowId')
  const status = c.req.query('status')
  const limit = Math.min(Number(c.req.query('limit') || 50), 200)
  const page = Number(c.req.query('page') || 1)
  
  let runs = Array.from(db.runs.values())
    .filter(r => r.userId === user.id)
    .filter(r => !wfId || r.workflowId === wfId)
    .filter(r => !status || r.status === status)
    .sort((a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime())
  
  const total = runs.length
  runs = runs.slice((page - 1) * limit, page * limit)
  
  return c.json({ runs, total, page, limit, pages: Math.ceil(total / limit) })
})

runsRouter.get('/stats', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  
  const allRuns = Array.from(db.runs.values()).filter(r => r.userId === user.id)
  const completed = allRuns.filter(r => r.status === 'COMPLETED')
  const failed = allRuns.filter(r => r.status === 'FAILED')
  const running = allRuns.filter(r => r.status === 'RUNNING')
  
  const totalDuration = completed.reduce((s, r) => s + (r.duration || 0), 0)
  const avgDuration = completed.length ? totalDuration / completed.length : 0
  
  // Group by day (last 7 days)
  const now = Date.now()
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now - (6 - i) * 86400000)
    const label = d.toLocaleDateString('en', { weekday: 'short' })
    const count = allRuns.filter(r => {
      if (!r.startedAt) return false
      const rd = new Date(r.startedAt)
      return rd.toDateString() === d.toDateString()
    }).length
    return { label, count, date: d.toISOString().split('T')[0] }
  })
  
  // Group by workflow
  const byWorkflow = new Map<string, { name: string; runs: number; success: number }>()
  allRuns.forEach(r => {
    const e = byWorkflow.get(r.workflowId) || { name: r.workflowName, runs: 0, success: 0 }
    e.runs++
    if (r.status === 'COMPLETED') e.success++
    byWorkflow.set(r.workflowId, e)
  })
  
  const topWorkflows = Array.from(byWorkflow.values())
    .sort((a, b) => b.runs - a.runs)
    .slice(0, 5)
    .map(w => ({ ...w, successRate: w.runs > 0 ? Math.round((w.success / w.runs) * 100) : 0 }))
  
  return c.json({
    total: allRuns.length,
    completed: completed.length,
    failed: failed.length,
    running: running.length,
    successRate: allRuns.length > 0 ? Math.round((completed.length / allRuns.length) * 100 * 10) / 10 : 0,
    avgDuration: Math.round(avgDuration),
    totalDuration,
    activeWorkflows: new Set(allRuns.map(r => r.workflowId)).size,
    runsLast7Days: days,
    topWorkflows,
    recentActivity: allRuns.slice(0, 10).map(r => ({
      id: r.id, workflowName: r.workflowName, status: r.status,
      startedAt: r.startedAt, duration: r.duration
    }))
  })
})

runsRouter.get('/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const run = db.runs.get(c.req.param('id'))
  if (!run || run.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  return c.json(run)
})

runsRouter.post('/:id/retry', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const run = db.runs.get(c.req.param('id'))
  if (!run || run.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  executeWorkflow(run.workflowId, user.id, run.input || {}, 'retry').catch(console.error)
  return c.json({ message: 'Retry started', workflowId: run.workflowId })
})

runsRouter.delete('/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const run = db.runs.get(c.req.param('id'))
  if (!run || run.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  db.runs.delete(run.id)
  return c.json({ success: true })
})

// SSE - Real-time run updates
runsRouter.get('/stream', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  
  const subscriberId = `${user.id}_${Date.now()}`
  
  const stream = new ReadableStream({
    start(ctrl) {
      db.sseSubscribers.set(subscriberId, ctrl)
      
      // Send initial state
      const initialData = JSON.stringify({ type: 'connected', userId: user.id, timestamp: new Date().toISOString() })
      ctrl.enqueue(new TextEncoder().encode(`event: connected\ndata: ${initialData}\n\n`))
      
      // Heartbeat
      const hb = setInterval(() => {
        try {
          ctrl.enqueue(new TextEncoder().encode(`: heartbeat\n\n`))
        } catch {
          clearInterval(hb)
          db.sseSubscribers.delete(subscriberId)
        }
      }, 15000)
    },
    cancel() {
      db.sseSubscribers.delete(subscriberId)
    }
  })
  
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    }
  })
})
