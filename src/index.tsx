import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'
import { db } from './lib/db'
import { executeWorkflow, runCode } from './lib/executor'
import { TEMPLATES } from './lib/templates'

const app = new Hono()

// ---- Middleware ----
app.use('/api/*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'Cookie'],
  credentials: true,
}))

// Auth middleware helper
async function getUser(c: any) {
  await db.ensureSeeded()
  const auth = c.req.header('Authorization') || ''
  const cookie = c.req.header('Cookie') || ''
  let token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (!token) {
    const match = cookie.match(/fg_session=([^;]+)/)
    token = match ? match[1] : ''
  }
  if (!token) return null
  const userId = db.getSession(token)
  if (!userId) return null
  return db.users.get(userId) || null
}

async function requireAuth(c: any) {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  return null
}

// ---- AUTH ROUTES ----
app.post('/api/auth/register', async (c) => {
  await db.ensureSeeded()
  const { email, name, password } = await c.req.json()
  if (!email || !name || !password) return c.json({ error: 'All fields required' }, 400)
  if (password.length < 6) return c.json({ error: 'Password must be at least 6 characters' }, 400)
  const user = await db.createUser(email.toLowerCase().trim(), name.trim(), password)
  if (!user) return c.json({ error: 'Email already registered' }, 409)
  const token = db.createSession(user.id)
  return c.json({
    user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan, extensionToken: user.extensionToken },
    token
  }, 201)
})

app.post('/api/auth/login', async (c) => {
  await db.ensureSeeded()
  const { email, password } = await c.req.json()
  if (!email || !password) return c.json({ error: 'Email and password required' }, 400)
  const user = await db.loginUser(email.toLowerCase().trim(), password)
  if (!user) return c.json({ error: 'Invalid email or password' }, 401)
  const token = db.createSession(user.id)
  const ws = db.workspaces.get(user.workspaceId)
  return c.json({
    user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan, workspace: ws, extensionToken: user.extensionToken },
    token
  })
})

app.post('/api/auth/logout', async (c) => {
  const auth = c.req.header('Authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (token) db.deleteSession(token)
  return c.json({ success: true })
})

app.get('/api/auth/me', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const ws = db.workspaces.get(user.workspaceId)
  const userWorkflows = db.getUserWorkflows(user.id)
  const userRuns = db.getUserRuns(user.id)
  const successRuns = userRuns.filter(r => r.status === 'COMPLETED').length
  return c.json({
    id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan,
    workspace: ws, extensionToken: user.extensionToken,
    stats: {
      workflows: userWorkflows.length,
      totalRuns: userRuns.length,
      successRate: userRuns.length ? Math.round(successRuns / userRuns.length * 100) : 0,
      activeIntegrations: Array.from(db.credentials.values()).filter(c => c.userId === user.id && c.status === 'connected').length
    }
  })
})

// ---- STATS ROUTES ----
app.get('/api/stats', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const runs = db.getUserRuns(user.id)
  const workflows = db.getUserWorkflows(user.id)
  const now = Date.now()
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now - (6 - i) * 86400000)
    const dayRuns = runs.filter(r => {
      const d = new Date(r.startedAt)
      return d.toDateString() === day.toDateString()
    })
    return {
      date: day.toLocaleDateString('en-US', { weekday: 'short' }),
      runs: dayRuns.length,
      success: dayRuns.filter(r => r.status === 'COMPLETED').length,
      failed: dayRuns.filter(r => r.status === 'FAILED').length,
    }
  })
  const successRuns = runs.filter(r => r.status === 'COMPLETED')
  const avgDuration = successRuns.length ? Math.round(successRuns.reduce((s, r) => s + (r.duration || 0), 0) / successRuns.length) : 0
  return c.json({
    totalRuns: runs.length, successRate: runs.length ? (successRuns.length / runs.length * 100).toFixed(1) : '0.0',
    avgDuration, activeWorkflows: workflows.filter(w => w.isActive).length,
    last7Days: last7,
    topWorkflows: workflows.map(w => ({ name: w.name, runs: w.runCount, successRate: w.runCount ? (w.successCount / w.runCount * 100).toFixed(1) : '0.0' }))
      .sort((a, b) => b.runs - a.runs).slice(0, 5)
  })
})

// Real-time SSE
app.get('/api/events', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const clientId = Math.random().toString(36).slice(2)
  const stream = new ReadableStream({
    start(controller) {
      db.addSSEClient(clientId, controller, user.id)
      const ping = setInterval(() => {
        try { controller.enqueue(new TextEncoder().encode(`:ping\n\n`)) } catch { clearInterval(ping) }
      }, 25000)
      // Send initial connected event
      try { controller.enqueue(new TextEncoder().encode(`event: connected\ndata: {"clientId":"${clientId}"}\n\n`)) } catch {}
    },
    cancel() { db.removeSSEClient(clientId) }
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' }
  })
})

// ---- WORKFLOW ROUTES ----
app.get('/api/workflows', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const workflows = db.getUserWorkflows(user.id)
  return c.json({ workflows, total: workflows.length })
})

app.get('/api/workflows/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wf = db.getWorkflow(c.req.param('id'), user.id)
  if (!wf) return c.json({ error: 'Not found' }, 404)
  return c.json(wf)
})

app.post('/api/workflows', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  const wf = db.createWorkflow(body, user.id, user.workspaceId)
  return c.json(wf, 201)
})

app.put('/api/workflows/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  const wf = db.updateWorkflow(c.req.param('id'), body, user.id)
  if (!wf) return c.json({ error: 'Not found' }, 404)
  return c.json(wf)
})

app.delete('/api/workflows/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const ok = db.deleteWorkflow(c.req.param('id'), user.id)
  return ok ? c.json({ success: true }) : c.json({ error: 'Not found' }, 404)
})

app.post('/api/workflows/:id/run', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json().catch(() => ({}))
  try {
    const run = await executeWorkflow(c.req.param('id'), user.id, body, 'manual')
    return c.json(run, 201)
  } catch (err: any) {
    return c.json({ error: err.message }, 400)
  }
})

// ---- RUNS ROUTES ----
app.get('/api/runs', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const wfId = c.req.query('workflowId')
  const runs = db.getUserRuns(user.id, wfId)
  return c.json({ runs, total: runs.length })
})

app.get('/api/runs/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const run = db.getRun(c.req.param('id'), user.id)
  if (!run) return c.json({ error: 'Not found' }, 404)
  return c.json(run)
})

app.post('/api/runs/:id/retry', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const run = db.getRun(c.req.param('id'), user.id)
  if (!run) return c.json({ error: 'Not found' }, 404)
  const newRun = await executeWorkflow(run.workflowId, user.id, run.input, 'retry')
  return c.json(newRun, 201)
})

// ---- CREDENTIALS ROUTES ----
app.get('/api/credentials', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const creds = Array.from(db.credentials.values()).filter(cr => cr.userId === user.id)
  return c.json({ credentials: creds })
})

app.post('/api/credentials/connect', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const { service } = await c.req.json()
  // Simulate OAuth flow
  return c.json({ url: `https://auth.flowgraph.io/oauth/${service}?state=mock_state_123&user=${user.id}`, state: 'mock_state_123' })
})

app.post('/api/credentials/mock-connect', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const { service } = await c.req.json()
  const serviceNames: Record<string, string> = {
    notion: 'Notion Workspace', google: 'Google Account', github: 'GitHub Personal',
    slack: 'Slack Workspace', stripe: 'Stripe Account', airtable: 'Airtable Base',
    linear: 'Linear Workspace', sendgrid: 'SendGrid', hubspot: 'HubSpot CRM'
  }
  const cred = {
    id: `cred_${Date.now()}`, userId: user.id, service,
    displayName: serviceNames[service] || `${service} Account`,
    status: 'connected' as const,
    scopes: ['read', 'write'],
    expiresAt: new Date(Date.now() + 86400000 * 30).toISOString(),
    lastUsed: new Date().toISOString(),
    encryptedToken: `enc_${service}_${Math.random().toString(36).slice(2)}`
  }
  db.credentials.set(cred.id, cred)
  return c.json(cred, 201)
})

app.delete('/api/credentials/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const cred = db.credentials.get(c.req.param('id'))
  if (!cred || cred.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  db.credentials.delete(c.req.param('id'))
  return c.json({ success: true })
})

// ---- TEMPLATES ROUTES ----
app.get('/api/templates', (c) => c.json({ templates: TEMPLATES, total: TEMPLATES.length }))

app.get('/api/templates/:id', async (c) => {
  const t = TEMPLATES.find(t => t.id === c.req.param('id'))
  return t ? c.json(t) : c.json({ error: 'Not found' }, 404)
})

app.post('/api/templates/:id/use', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const t = TEMPLATES.find(t => t.id === c.req.param('id'))
  if (!t) return c.json({ error: 'Not found' }, 404)
  const wf = db.createWorkflow({
    name: t.name, description: t.description,
    triggerType: t.triggerType as any, graph: t.graph as any
  }, user.id, user.workspaceId)
  // Create a code file for the template
  if (t.code) {
    const ext = t.code.includes('async def') ? 'py' : 'js'
    db.createFile({ name: `${t.name.toLowerCase().replace(/\s+/g, '_')}.${ext}`, language: ext === 'py' ? 'python' : 'javascript', content: t.code }, user.id, user.workspaceId)
  }
  return c.json({ workflow: wf, message: 'Template imported successfully!' }, 201)
})

// ---- CODE / IDE ROUTES ----
app.get('/api/files', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const files = db.getUserFiles(user.id)
  return c.json({ files, total: files.length })
})

app.get('/api/files/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const f = db.getFile(c.req.param('id'), user.id)
  return f ? c.json(f) : c.json({ error: 'Not found' }, 404)
})

app.post('/api/files', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  const f = db.createFile(body, user.id, user.workspaceId)
  return c.json(f, 201)
})

app.put('/api/files/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  const f = db.updateFile(c.req.param('id'), body, user.id)
  return f ? c.json(f) : c.json({ error: 'Not found' }, 404)
})

app.delete('/api/files/:id', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const ok = db.deleteFile(c.req.param('id'), user.id)
  return ok ? c.json({ success: true }) : c.json({ error: 'Not found' }, 404)
})

app.post('/api/files/:id/run', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const f = db.getFile(c.req.param('id'), user.id)
  if (!f) return c.json({ error: 'Not found' }, 404)
  const result = await runCode(f.language, f.content)
  return c.json(result)
})

app.post('/api/code/run', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const { language, code } = await c.req.json()
  const result = await runCode(language || 'javascript', code || '')
  return c.json(result)
})

// GitHub integration
app.post('/api/github/push', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const { repo, branch, message, files } = await c.req.json()
  // Simulate GitHub push
  await new Promise(r => setTimeout(r, 800))
  return c.json({
    success: true,
    commit: {
      sha: Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10),
      message, branch: branch || 'main',
      url: `https://github.com/${repo}/commit/abc123`,
      files: files?.length || 0
    }
  })
})

app.get('/api/github/repos', async (c) => {
  const user = await getUser(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  return c.json({
    repos: [
      { id: 1, name: 'my-automation-scripts', fullName: `${user.name.toLowerCase().replace(' ', '')}/my-automation-scripts`, private: false, language: 'JavaScript', stars: 12, updatedAt: new Date(Date.now() - 86400000).toISOString() },
      { id: 2, name: 'flowgraph-workflows', fullName: `${user.name.toLowerCase().replace(' ', '')}/flowgraph-workflows`, private: true, language: 'TypeScript', stars: 4, updatedAt: new Date(Date.now() - 3600000).toISOString() },
      { id: 3, name: 'notion-automation', fullName: `${user.name.toLowerCase().replace(' ', '')}/notion-automation`, private: false, language: 'Python', stars: 28, updatedAt: new Date(Date.now() - 86400000 * 3).toISOString() },
    ]
  })
})

// Extension token verify
app.get('/api/extension/verify', async (c) => {
  const token = c.req.header('X-Extension-Token') || c.req.query('token')
  if (!token) return c.json({ error: 'Token required' }, 400)
  const user = Array.from(db.users.values()).find(u => u.extensionToken === token)
  if (!user) return c.json({ error: 'Invalid token' }, 401)
  return c.json({ valid: true, user: { id: user.id, name: user.name, email: user.email, plan: user.plan } })
})

app.post('/api/extension/trigger', async (c) => {
  const token = c.req.header('X-Extension-Token') || ''
  const user = Array.from(db.users.values()).find(u => u.extensionToken === token)
  if (!user) return c.json({ error: 'Invalid token' }, 401)
  const { workflowId, data, source } = await c.req.json()
  const wf = db.getWorkflow(workflowId, user.id)
  if (!wf) return c.json({ error: 'Workflow not found' }, 404)
  const run = await executeWorkflow(workflowId, user.id, data, source || 'extension')
  return c.json({ runId: run.id, status: run.status })
})

// ---- STATIC ASSETS & SPA ----
app.use('/static/*', serveStatic({ root: './public' }))

// ---- MAIN SPA HTML ----
app.get('*', async (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>FlowGraph — Visual Automation Platform</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%236366f1'/><circle cx='8' cy='16' r='4' fill='white'/><circle cx='24' cy='8' r='4' fill='white'/><circle cx='24' cy='24' r='4' fill='white'/><line x1='12' y1='16' x2='20' y2='10' stroke='white' stroke-width='2'/><line x1='12' y1='16' x2='20' y2='22' stroke='white' stroke-width='2'/></svg>"/>
  <!-- Fonts -->
  <link rel="preconnect" href="https://fonts.googleapis.com"/>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet"/>
  <!-- Icons (FontAwesome only - no Tailwind CDN) -->
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.0/css/all.min.css"/>
  <!-- CDN Libraries (loaded before body so available to app.js) -->
  <script src="https://cdn.jsdelivr.net/npm/axios@1.6.8/dist/axios.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/dayjs.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/plugin/relativeTime.js"></script>
  <!-- Monaco Editor Loader -->
  <script src="https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs/loader.js"></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    :root {
      --bg: #0b0b0f;
      --bg-2: #111118;
      --bg-3: #16161f;
      --surface: #1c1c27;
      --surface-2: #22222f;
      --surface-3: #2a2a3d;
      --border: #2d2d42;
      --border-light: #3a3a52;
      --text: #e8e8f0;
      --text-2: #a0a0b8;
      --text-3: #6b6b85;
      --primary: #6366f1;
      --primary-2: #4f46e5;
      --primary-3: #818cf8;
      --primary-glow: rgba(99,102,241,0.15);
      --success: #22c55e;
      --warning: #f59e0b;
      --danger: #ef4444;
      --info: #38bdf8;
      --purple: #a855f7;
      --pink: #ec4899;
      --sidebar-w: 220px;
    }
    html, body { margin: 0; padding: 0; font-family: 'Inter', system-ui, sans-serif; background: var(--bg); color: var(--text); font-size: 14px; line-height: 1.5; }
    ::-webkit-scrollbar { width: 5px; height: 5px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--border); border-radius: 10px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--border-light); }
    /* Layout */
    #app { min-height: 100vh; }
    .sidebar { width: var(--sidebar-w); min-height: 100vh; background: var(--bg-2); border-right: 1px solid var(--border); position: fixed; top: 0; left: 0; z-index: 100; display: flex; flex-direction: column; overflow: hidden; }
    .main { margin-left: var(--sidebar-w); min-height: 100vh; display: flex; flex-direction: column; }
    .topbar { height: 52px; background: var(--bg-2); border-bottom: 1px solid var(--border); display: flex; align-items: center; padding: 0 20px; position: sticky; top: 0; z-index: 50; flex-shrink: 0; }
    .page { flex: 1; padding: 24px; overflow-y: auto; }
    /* Sidebar */
    .sidebar-logo { padding: 16px 16px 8px; display: flex; align-items: center; gap: 10px; }
    .logo-mark { width: 28px; height: 28px; background: var(--primary); border-radius: 7px; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: white; flex-shrink: 0; }
    .logo-text { font-size: 15px; font-weight: 700; color: var(--text); letter-spacing: -0.3px; }
    .nav-section-label { font-size: 10px; font-weight: 600; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.8px; padding: 12px 16px 4px; }
    .nav-item { display: flex; align-items: center; gap: 9px; padding: 8px 12px; margin: 1px 8px; border-radius: 7px; cursor: pointer; font-size: 13px; color: var(--text-2); transition: all 0.1s; white-space: nowrap; }
    .nav-item:hover { background: var(--surface); color: var(--text); }
    .nav-item.active { background: var(--primary-glow); color: var(--primary-3); }
    .nav-item.active i { color: var(--primary); }
    .nav-icon { width: 16px; text-align: center; font-size: 13px; color: var(--text-3); flex-shrink: 0; }
    .nav-item.active .nav-icon { color: var(--primary); }
    .sidebar-footer { margin-top: auto; padding: 12px; border-top: 1px solid var(--border); }
    .user-info { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 8px; cursor: pointer; transition: background 0.1s; }
    .user-info:hover { background: var(--surface); }
    .avatar { width: 28px; height: 28px; border-radius: 50%; background: linear-gradient(135deg, var(--primary), var(--purple)); display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; color: white; flex-shrink: 0; }
    .avatar-lg { width: 40px; height: 40px; border-radius: 50%; font-size: 14px; }
    .avatar-xl { width: 56px; height: 56px; border-radius: 50%; font-size: 18px; }
    /* Buttons */
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer; border: none; outline: none; transition: all 0.15s; white-space: nowrap; }
    .btn-primary { background: var(--primary); color: white; }
    .btn-primary:hover { background: var(--primary-2); transform: translateY(-1px); box-shadow: 0 4px 12px rgba(99,102,241,0.3); }
    .btn-secondary { background: var(--surface-3); color: var(--text); border: 1px solid var(--border); }
    .btn-secondary:hover { border-color: var(--border-light); background: var(--surface-2); }
    .btn-ghost { background: transparent; color: var(--text-2); }
    .btn-ghost:hover { background: var(--surface); color: var(--text); }
    .btn-danger { background: rgba(239,68,68,0.1); color: var(--danger); border: 1px solid rgba(239,68,68,0.2); }
    .btn-danger:hover { background: rgba(239,68,68,0.2); }
    .btn-success { background: rgba(34,197,94,0.1); color: var(--success); border: 1px solid rgba(34,197,94,0.2); }
    .btn-success:hover { background: rgba(34,197,94,0.2); }
    .btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 6px; }
    .btn-xs { padding: 3px 8px; font-size: 11px; border-radius: 5px; }
    .btn-icon { padding: 7px; border-radius: 7px; }
    /* Cards */
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }
    .card-hover { transition: all 0.2s; cursor: pointer; }
    .card-hover:hover { border-color: var(--primary); transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,0.3); }
    /* Badges */
    .badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 20px; font-size: 11px; font-weight: 600; }
    .badge-success { background: rgba(34,197,94,0.12); color: var(--success); }
    .badge-danger { background: rgba(239,68,68,0.12); color: var(--danger); }
    .badge-warning { background: rgba(245,158,11,0.12); color: var(--warning); }
    .badge-info { background: rgba(56,189,248,0.12); color: var(--info); }
    .badge-purple { background: rgba(168,85,247,0.12); color: var(--purple); }
    .badge-gray { background: rgba(107,107,133,0.12); color: var(--text-3); }
    .badge-primary { background: var(--primary-glow); color: var(--primary-3); }
    /* Form elements */
    .input { background: var(--bg-3); border: 1px solid var(--border); border-radius: 7px; padding: 8px 12px; color: var(--text); font-size: 13px; font-family: inherit; outline: none; transition: border-color 0.15s; width: 100%; }
    .input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-glow); }
    .input::placeholder { color: var(--text-3); }
    select.input option { background: var(--surface); }
    .input-label { font-size: 12px; font-weight: 500; color: var(--text-2); margin-bottom: 5px; }
    /* Tabs */
    .tabs { display: flex; border-bottom: 1px solid var(--border); gap: 0; }
    .tab { padding: 10px 18px; cursor: pointer; font-size: 13px; font-weight: 500; color: var(--text-3); border-bottom: 2px solid transparent; margin-bottom: -1px; transition: all 0.15s; }
    .tab:hover { color: var(--text-2); }
    .tab.active { color: var(--text); border-bottom-color: var(--primary); }
    /* Status indicators */
    .status-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .status-dot.running { background: var(--info); animation: pulse 1.5s infinite; }
    .status-dot.completed { background: var(--success); }
    .status-dot.failed { background: var(--danger); }
    .status-dot.pending { background: var(--text-3); }
    /* Animations */
    @keyframes pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.6; transform: scale(1.15); } }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes slideIn { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: translateX(0); } }
    @keyframes slideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
    .fade-in { animation: fadeIn 0.2s ease-out; }
    .slide-in { animation: slideIn 0.2s ease-out; }
    .slide-up { animation: slideUp 0.25s ease-out; }
    .spin { animation: spin 1s linear infinite; }
    /* Workflow canvas */
    .canvas-wrap { position: relative; overflow: hidden; background: var(--bg); background-image: radial-gradient(var(--border) 1px, transparent 1px); background-size: 24px 24px; }
    .canvas-node { position: absolute; background: var(--surface); border: 1.5px solid var(--border); border-radius: 10px; min-width: 160px; cursor: grab; user-select: none; transition: box-shadow 0.15s; }
    .canvas-node:hover { border-color: var(--border-light); box-shadow: 0 4px 20px rgba(0,0,0,0.4); }
    .canvas-node.selected { border-color: var(--primary); box-shadow: 0 0 0 2px var(--primary-glow), 0 4px 20px rgba(0,0,0,0.4); }
    .canvas-node.dragging { cursor: grabbing; opacity: 0.9; z-index: 100; }
    .node-header { padding: 10px 12px; border-radius: 8px 8px 0 0; display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; }
    .node-body { padding: 8px 12px; font-size: 11px; color: var(--text-2); border-top: 1px solid var(--border); }
    .node-handle { width: 10px; height: 10px; border-radius: 50%; border: 2px solid; position: absolute; cursor: crosshair; transition: transform 0.15s; }
    .node-handle:hover { transform: scale(1.4); }
    .handle-left { left: -5px; top: 50%; transform: translateY(-50%); background: var(--bg); border-color: var(--primary); }
    .handle-right { right: -5px; top: 50%; transform: translateY(-50%); background: var(--primary); border-color: var(--primary); }
    .handle-left:hover { transform: translateY(-50%) scale(1.4); }
    .handle-right:hover { transform: translateY(-50%) scale(1.4); }
    /* Node type colors */
    .node-trigger .node-header { background: linear-gradient(135deg, #1a1040, #2d1b6e); color: #c4b5fd; }
    .node-action .node-header { background: linear-gradient(135deg, #0c2240, #1e3a6e); color: #93c5fd; }
    .node-condition .node-header { background: linear-gradient(135deg, #182400, #2d4100); color: #a3e635; }
    .node-transform .node-header { background: linear-gradient(135deg, #1a1000, #3b2800); color: #fbbf24; }
    .node-delay .node-header { background: linear-gradient(135deg, #1a0030, #38006e); color: #d8b4fe; }
    /* Panel */
    .panel { background: var(--bg-2); border-left: 1px solid var(--border); width: 280px; flex-shrink: 0; overflow-y: auto; }
    /* IDE / Code Editor */
    .ide-wrap { display: flex; height: calc(100vh - 52px); }
    .ide-sidebar { width: 220px; background: var(--bg-2); border-right: 1px solid var(--border); display: flex; flex-direction: column; flex-shrink: 0; }
    .ide-editor { flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .ide-terminal { background: var(--bg); border-top: 1px solid var(--border); min-height: 160px; max-height: 300px; overflow-y: auto; font-family: 'JetBrains Mono', monospace; font-size: 12px; }
    .file-item { display: flex; align-items: center; gap: 7px; padding: 6px 14px; cursor: pointer; font-size: 12px; color: var(--text-2); border-left: 2px solid transparent; transition: all 0.1s; }
    .file-item:hover { background: var(--surface); color: var(--text); }
    .file-item.active { background: var(--primary-glow); color: var(--text); border-left-color: var(--primary); }
    .lang-icon { width: 16px; text-align: center; font-size: 11px; }
    /* Modals */
    .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.7); display: flex; align-items: center; justify-content: center; z-index: 500; backdrop-filter: blur(4px); animation: fadeIn 0.15s; }
    .modal { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 24px; min-width: 440px; max-width: 600px; width: 90%; animation: slideUp 0.2s; max-height: 90vh; overflow-y: auto; }
    .modal-sm { min-width: 340px; max-width: 420px; }
    /* Toast */
    #toast-container { position: fixed; bottom: 20px; right: 20px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
    .toast { background: var(--surface-2); border: 1px solid var(--border); border-radius: 9px; padding: 11px 15px; display: flex; align-items: center; gap: 10px; font-size: 13px; min-width: 280px; box-shadow: 0 8px 24px rgba(0,0,0,0.4); animation: slideIn 0.25s ease-out; pointer-events: all; }
    .toast.success { border-color: var(--success); }
    .toast.error { border-color: var(--danger); }
    .toast.info { border-color: var(--info); }
    .toast.warn { border-color: var(--warning); }
    /* Stat cards */
    .stat-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 20px; }
    .stat-value { font-size: 26px; font-weight: 700; color: var(--text); line-height: 1; }
    .stat-label { font-size: 12px; color: var(--text-3); margin-top: 4px; }
    .stat-change { font-size: 11px; padding: 2px 7px; border-radius: 20px; font-weight: 600; }
    .stat-up { background: rgba(34,197,94,0.12); color: var(--success); }
    .stat-down { background: rgba(239,68,68,0.12); color: var(--danger); }
    /* Chart bars */
    .chart-col { display: flex; flex-direction: column; align-items: center; gap: 4px; flex: 1; }
    .chart-bar-wrap { display: flex; align-items: flex-end; gap: 2px; height: 80px; }
    .chart-bar { border-radius: 3px 3px 0 0; min-height: 2px; transition: height 0.5s ease; width: 10px; }
    /* Workflow builder palette */
    .palette-item { display: flex; align-items: center; gap: 9px; padding: 9px 12px; margin: 2px 8px; border-radius: 7px; cursor: grab; border: 1px solid var(--border); background: var(--bg-3); font-size: 12px; transition: all 0.15s; user-select: none; }
    .palette-item:hover { border-color: var(--primary); background: var(--primary-glow); }
    .palette-item:active { cursor: grabbing; }
    /* Logs */
    .log-line { padding: 3px 12px; font-family: 'JetBrains Mono', monospace; font-size: 11.5px; border-left: 2.5px solid transparent; line-height: 1.7; }
    .log-info { border-color: var(--info); color: var(--text-2); }
    .log-success { border-color: var(--success); color: var(--success); }
    .log-error { border-color: var(--danger); color: var(--danger); }
    .log-warn { border-color: var(--warning); color: var(--warning); }
    /* Misc */
    .kbd { background: var(--surface-3); border: 1px solid var(--border-light); border-radius: 4px; padding: 1px 6px; font-size: 11px; font-family: 'JetBrains Mono', monospace; }
    .divider { border: none; border-top: 1px solid var(--border); margin: 16px 0; }
    .empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 24px; color: var(--text-3); text-align: center; gap: 12px; }
    .gradient-text { background: linear-gradient(135deg, var(--primary-3), #34d399); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; }
    .glow { box-shadow: 0 0 24px var(--primary-glow); }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .monospace { font-family: 'JetBrains Mono', monospace; }
    /* Login page */
    .auth-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); background-image: radial-gradient(ellipse at 50% 0%, rgba(99,102,241,0.12) 0%, transparent 60%); }
    .auth-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 36px; width: 100%; max-width: 400px; }
    /* Responsive */
    @media (max-width: 768px) { :root { --sidebar-w: 0px; } .sidebar { transform: translateX(-100%); } .main { margin-left: 0; } }
    /* Integration cards */
    .integration-card { border: 1px solid var(--border); border-radius: 10px; padding: 18px; background: var(--surface); transition: all 0.2s; }
    .integration-card:hover { border-color: var(--border-light); }
    .integration-card.connected { border-color: rgba(34,197,94,0.3); }
    /* Template card */
    .template-card { border: 1px solid var(--border); border-radius: 10px; padding: 20px; background: var(--surface); cursor: pointer; transition: all 0.2s; }
    .template-card:hover { border-color: var(--primary); transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,0.3); }
    /* Run timeline */
    .timeline { position: relative; }
    .timeline::before { content: ''; position: absolute; left: 15px; top: 20px; bottom: 0; width: 1.5px; background: var(--border); }
    .timeline-item { display: flex; gap: 14px; padding: 10px 0; position: relative; z-index: 1; }
    .timeline-dot { width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 9px; margin-top: 1px; }
    /* Search */
    .search-wrap { position: relative; }
    .search-wrap i { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-3); font-size: 12px; }
    .search-input { padding-left: 30px !important; }
    /* Progress bar */
    .progress { height: 4px; background: var(--surface-3); border-radius: 10px; overflow: hidden; }
    .progress-fill { height: 100%; border-radius: 10px; background: var(--primary); transition: width 0.5s ease; }
    /* Tooltip */
    [data-tip] { position: relative; }
    [data-tip]:hover::after { content: attr(data-tip); position: absolute; bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); background: var(--surface-3); border: 1px solid var(--border); border-radius: 5px; padding: 4px 9px; font-size: 11px; white-space: nowrap; color: var(--text); z-index: 999; pointer-events: none; }
    /* Command palette */
    .cmd-palette { position: fixed; top: 20vh; left: 50%; transform: translateX(-50%); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; width: 560px; max-width: 90vw; z-index: 1000; box-shadow: 0 20px 60px rgba(0,0,0,0.6); animation: slideUp 0.2s; }
    .cmd-input { background: transparent; border: none; border-bottom: 1px solid var(--border); padding: 14px 16px; font-size: 15px; color: var(--text); outline: none; width: 100%; font-family: inherit; }
    .cmd-item { padding: 9px 16px; cursor: pointer; font-size: 13px; display: flex; align-items: center; gap: 10px; }
    .cmd-item:hover, .cmd-item.focused { background: var(--primary-glow); color: var(--text); }
  </style>
</head>
<body>
<div id="app"></div>
<div id="toast-container"></div>
<div id="modal-container"></div>
<script>
// Init dayjs plugin immediately after body
dayjs.extend(window.dayjs_plugin_relativeTime);
</script>
<script src="/static/fg-app.js" defer></script>
</body>
</html>`)
})

export default app
