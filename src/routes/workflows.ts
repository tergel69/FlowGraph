import { Hono } from 'hono'
import { db, generateId, getSessionUser } from '../lib/db'
import { executeWorkflow, triggerWebhook } from '../lib/executor'

export const workflowsRouter = new Hono()

function auth(c: any) {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return null
  return getSessionUser(token)
}

workflowsRouter.get('/', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const workflows = Array.from(db.workflows.values())
    .filter(w => w.userId === user.id)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  return c.json({ workflows, total: workflows.length })
})

workflowsRouter.get('/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.workflows.get(c.req.param('id'))
  if (!wf || wf.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  return c.json(wf)
})

workflowsRouter.post('/', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  const ws = Array.from(db.workspaces.values()).find(w => w.ownerId === user.id)
  
  const wf = {
    id: generateId('wf'),
    workspaceId: ws?.id || 'ws_default',
    userId: user.id,
    version: 1, isActive: true,
    tags: body.tags || [],
    webhookSecret: `whsec_${generateId('sec').replace('sec_', '')}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    graph: { nodes: [], edges: [] },
    ...body,
  }
  db.workflows.set(wf.id, wf)
  db.broadcast('workflow:created', { id: wf.id, name: wf.name })
  return c.json(wf, 201)
})

workflowsRouter.put('/:id', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.workflows.get(c.req.param('id'))
  if (!wf || wf.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  const body = await c.req.json()
  const updated = { ...wf, ...body, userId: user.id, version: wf.version + (body.graph ? 1 : 0), updatedAt: new Date().toISOString() }
  db.workflows.set(wf.id, updated)
  db.broadcast('workflow:updated', { id: updated.id, name: updated.name })
  return c.json(updated)
})

workflowsRouter.delete('/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.workflows.get(c.req.param('id'))
  if (!wf || wf.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  db.workflows.delete(wf.id)
  return c.json({ success: true })
})

workflowsRouter.post('/:id/run', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.workflows.get(c.req.param('id'))
  if (!wf || wf.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  const body = await c.req.json().catch(() => ({}))
  
  // Run async
  executeWorkflow(wf.id, user.id, body, 'manual').catch(console.error)
  
  return c.json({ message: 'Workflow execution started', workflowId: wf.id })
})

// Webhook trigger (public endpoint)
workflowsRouter.post('/webhook/:secret', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  const run = await triggerWebhook(c.req.param('secret'), body)
  if (!run) return c.json({ error: 'Webhook not found' }, 404)
  return c.json({ runId: run.id, status: run.status })
})

// Duplicate workflow
workflowsRouter.post('/:id/duplicate', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.workflows.get(c.req.param('id'))
  if (!wf || wf.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  const copy = {
    ...wf,
    id: generateId('wf'),
    name: `${wf.name} (copy)`,
    version: 1,
    webhookSecret: `whsec_${generateId('sec').replace('sec_', '')}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  db.workflows.set(copy.id, copy)
  return c.json(copy, 201)
})
