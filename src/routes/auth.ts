import { Hono } from 'hono'
import { db, hashPassword, verifyPassword, generateToken, generateId, getSessionUser } from '../lib/db'

export const authRouter = new Hono()

authRouter.post('/register', async (c) => {
  const { email, name, password } = await c.req.json()
  if (!email || !name || !password) return c.json({ error: 'email, name and password required' }, 400)
  if (password.length < 8) return c.json({ error: 'Password must be at least 8 characters' }, 400)
  
  const existing = Array.from(db.users.values()).find(u => u.email === email)
  if (existing) return c.json({ error: 'Email already registered' }, 409)
  
  const userId = generateId('user')
  const wsId = generateId('ws')
  const initials = name.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
  
  db.users.set(userId, {
    id: userId, email, name, avatar: initials,
    passwordHash: hashPassword(password),
    plan: 'Free',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  
  db.workspaces.set(wsId, {
    id: wsId, name: `${name}'s Workspace`, ownerId: userId,
    createdAt: new Date().toISOString(),
  })
  
  const token = generateToken()
  db.sessions.set(token, {
    token, userId,
    expiresAt: new Date(Date.now() + 7 * 24 * 3600000).toISOString(),
    createdAt: new Date().toISOString(),
  })
  
  return c.json({ token, user: { id: userId, email, name, avatar: initials, plan: 'Free' } }, 201)
})

authRouter.post('/login', async (c) => {
  const { email, password } = await c.req.json()
  if (!email || !password) return c.json({ error: 'email and password required' }, 400)
  
  // Demo shortcut
  if (email === 'demo@flowgraph.io' && password === 'demo1234') {
    const user = db.users.get('user_demo')!
    const token = generateToken()
    db.sessions.set(token, {
      token, userId: 'user_demo',
      expiresAt: new Date(Date.now() + 7 * 24 * 3600000).toISOString(),
      createdAt: new Date().toISOString(),
    })
    const ws = Array.from(db.workspaces.values()).find(w => w.ownerId === 'user_demo')
    return c.json({ token, user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, workspace: ws })
  }
  
  const user = Array.from(db.users.values()).find(u => u.email === email)
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return c.json({ error: 'Invalid email or password' }, 401)
  }
  
  const token = generateToken()
  db.sessions.set(token, {
    token, userId: user.id,
    expiresAt: new Date(Date.now() + 7 * 24 * 3600000).toISOString(),
    createdAt: new Date().toISOString(),
  })
  
  const ws = Array.from(db.workspaces.values()).find(w => w.ownerId === user.id)
  return c.json({ token, user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, workspace: ws })
})

authRouter.post('/logout', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (token) db.sessions.delete(token)
  return c.json({ success: true })
})

authRouter.get('/me', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return c.json({ error: 'Unauthorized' }, 401)
  const user = getSessionUser(token)
  if (!user) return c.json({ error: 'Session expired' }, 401)
  
  const ws = Array.from(db.workspaces.values()).find(w => w.ownerId === user.id)
  const myWorkflows = Array.from(db.workflows.values()).filter(w => w.userId === user.id)
  const myRuns = Array.from(db.runs.values()).filter(r => r.userId === user.id)
  const myCreds = Array.from(db.credentials.values()).filter(cr => cr.userId === user.id)
  
  return c.json({
    id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan,
    githubUsername: user.githubUsername,
    workspace: ws,
    stats: {
      workflows: myWorkflows.length,
      activeWorkflows: myWorkflows.filter(w => w.isActive).length,
      totalRuns: myRuns.length,
      completedRuns: myRuns.filter(r => r.status === 'COMPLETED').length,
      failedRuns: myRuns.filter(r => r.status === 'FAILED').length,
      activeIntegrations: myCreds.filter(c => c.status === 'connected').length,
    }
  })
})

authRouter.put('/me', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return c.json({ error: 'Unauthorized' }, 401)
  const user = getSessionUser(token)
  if (!user) return c.json({ error: 'Session expired' }, 401)
  
  const body = await c.req.json()
  const updated = { ...user, ...body, updatedAt: new Date().toISOString() }
  db.users.set(user.id, updated)
  return c.json({ success: true, name: updated.name })
})
