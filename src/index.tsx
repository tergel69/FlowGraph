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
  <!-- Icons & Tailwind -->
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.0/css/all.min.css"/>
  <!-- Monaco Editor CDN -->
  <script src="https://cdn.jsdelivr.net/npm/axios@1.6.8/dist/axios.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/dayjs.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/plugin/relativeTime.js"></script>
  <script>dayjs.extend(window.dayjs_plugin_relativeTime);</script>
  <!-- Monaco Editor -->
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
// ================================================================
// FlowGraph — Production SPA
// Auth + VS Code IDE + Workflow Builder + Real-time Stats
// ================================================================

'use strict';

// ---- Core State ----
const state = {
  user: null,
  token: localStorage.getItem('fg_token') || '',
  view: 'dashboard',
  subView: null,
  data: {},
  eventSource: null,
  liveStats: {},
  ideState: { files: [], activeFileId: null, editor: null, terminal: [], githubPushing: false },
  builderState: { nodes: [], edges: [], selectedNodeId: null, pan: { x: 0, y: 0 }, zoom: 1, dragging: null, connecting: null, currentWorkflowId: null },
  cmdPaletteOpen: false,
}

// ---- API ----
const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' }
})
api.interceptors.request.use(cfg => {
  if (state.token) cfg.headers.Authorization = 'Bearer ' + state.token
  return cfg
})
api.interceptors.response.use(r => r, err => {
  if (err.response?.status === 401 && state.view !== 'login' && state.view !== 'register') {
    logout()
  }
  return Promise.reject(err)
})

// ---- Toast ----
function toast(msg, type = 'info', duration = 3500) {
  const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle', warn: 'fa-triangle-exclamation' }
  const colors = { success: '#22c55e', error: '#ef4444', info: '#38bdf8', warn: '#f59e0b' }
  const el = document.createElement('div')
  el.className = \`toast \${type}\`
  el.innerHTML = \`<i class="fas \${icons[type]||icons.info}" style="color:\${colors[type]||colors.info}"></i><span>\${msg}</span>\`
  const container = document.getElementById('toast-container')
  container.appendChild(el)
  setTimeout(() => { el.style.animation = 'slideIn 0.25s reverse'; setTimeout(() => el.remove(), 250) }, duration)
}

// ---- Navigation ----
function navigate(view, sub = null, data = {}) {
  state.view = view
  state.subView = sub
  if (data) Object.assign(state.data, data)
  render()
  if (view !== 'builder') state.builderState.selectedNodeId = null
  window.scrollTo(0, 0)
}

// ---- SSE Real-time ----
function initSSE() {
  if (state.eventSource) { state.eventSource.close(); state.eventSource = null }
  if (!state.token) return
  const es = new EventSource('/api/events?token=' + state.token)
  es.addEventListener('run:started', e => {
    const d = JSON.parse(e.data)
    toast(\`▶ Workflow started: \${d.workflowName}\`, 'info')
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('run:completed', e => {
    const d = JSON.parse(e.data)
    toast(\`✓ Run completed in \${(d.duration/1000).toFixed(1)}s\`, 'success')
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('run:failed', e => {
    const d = JSON.parse(e.data)
    toast(\`✗ Run failed: \${d.error}\`, 'error', 5000)
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('step:running', e => {
    if (state.view === 'run-detail') setTimeout(render, 200)
  })
  es.onerror = () => { setTimeout(initSSE, 5000) }
  state.eventSource = es
}

// ---- Auth ----
async function login(email, password) {
  try {
    const { data } = await api.post('/auth/login', { email, password })
    state.token = data.token
    state.user = data.user
    localStorage.setItem('fg_token', data.token)
    initSSE()
    navigate('dashboard')
    toast(\`Welcome back, \${data.user.name}!\`, 'success')
  } catch (err) {
    toast(err.response?.data?.error || 'Login failed', 'error')
  }
}

async function register(email, name, password) {
  try {
    const { data } = await api.post('/auth/register', { email, name, password })
    state.token = data.token
    state.user = data.user
    localStorage.setItem('fg_token', data.token)
    initSSE()
    navigate('dashboard')
    toast(\`Welcome to FlowGraph, \${data.user.name}!\`, 'success')
  } catch (err) {
    toast(err.response?.data?.error || 'Registration failed', 'error')
  }
}

function logout() {
  api.post('/auth/logout').catch(() => {})
  state.token = ''
  state.user = null
  localStorage.removeItem('fg_token')
  if (state.eventSource) { state.eventSource.close(); state.eventSource = null }
  navigate('login')
}

async function loadUser() {
  if (!state.token) return false
  try {
    const { data } = await api.get('/auth/me')
    state.user = data
    return true
  } catch { return false }
}

// ================================================================
// RENDER FUNCTIONS
// ================================================================

function render() {
  const app = document.getElementById('app')
  if (!state.token || !state.user) {
    app.innerHTML = state.view === 'register' ? renderRegisterPage() : renderLoginPage()
    attachAuthHandlers()
    return
  }
  if (state.view === 'builder') {
    app.innerHTML = renderBuilderPage()
    initCanvas()
    return
  }
  if (state.view === 'ide') {
    app.innerHTML = renderIDELayout()
    initIDE()
    return
  }
  // Show skeleton while async page loads
  app.innerHTML = \`<div style="display:flex"><div class="sidebar">\${renderSidebar()}</div><div class="main">\${renderTopbar()}<div class="page" id="page-content"><div style="display:flex;align-items:center;justify-content:center;height:200px"><i class="fas fa-spinner spin" style="font-size:24px;color:var(--text-3)"></i></div></div></div>\`
  // Load page content async
  renderPage().then(content => {
    const el = document.getElementById('page-content')
    if (el) el.outerHTML = content
    attachHandlers()
  }).catch(err => {
    const el = document.getElementById('page-content')
    if (el) el.innerHTML = \`<div style="padding:40px;color:var(--danger)"><i class="fas fa-exclamation-triangle"></i> Error loading page: \${err.message}</div>\`
  })
}

// ---- Sidebar ----
function renderSidebar() {
  const u = state.user
  const navItems = [
    { id: 'dashboard', icon: 'fa-chart-line', label: 'Dashboard' },
    { id: 'workflows', icon: 'fa-diagram-project', label: 'Workflows' },
    { id: 'builder', icon: 'fa-wand-magic-sparkles', label: 'Builder' },
    { id: 'runs', icon: 'fa-history', label: 'Run History' },
    { id: 'integrations', icon: 'fa-plug', label: 'Integrations' },
    { id: 'templates', icon: 'fa-layer-group', label: 'Templates' },
    { id: 'ide', icon: 'fa-terminal', label: 'Code IDE' },
    { id: 'settings', icon: 'fa-cog', label: 'Settings' },
  ]
  return \`
    <div class="sidebar-logo">
      <div class="logo-mark">FG</div>
      <span class="logo-text">FlowGraph</span>
      <span class="badge badge-primary" style="margin-left:auto;font-size:9px">\${u?.plan}</span>
    </div>
    <nav style="padding:8px 0;flex:1">
      \${navItems.map(n => \`
        <div class="nav-item \${state.view === n.id ? 'active' : ''}" onclick="navigate('\${n.id}')">
          <i class="fas \${n.icon} nav-icon"></i>
          <span>\${n.label}</span>
        </div>
      \`).join('')}
    </nav>
    <div class="sidebar-footer">
      <div class="user-info" onclick="navigate('settings')">
        <div class="avatar">\${u?.avatar || '??'}</div>
        <div style="min-width:0">
          <div style="font-size:12px;font-weight:600;color:var(--text);truncate">\${u?.name}</div>
          <div style="font-size:11px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${u?.email}</div>
        </div>
        <button class="btn btn-ghost btn-icon btn-sm" onclick="event.stopPropagation();logout()" data-tip="Logout" style="margin-left:auto;flex-shrink:0">
          <i class="fas fa-sign-out-alt" style="font-size:12px;color:var(--text-3)"></i>
        </button>
      </div>
    </div>
  \`
}

function renderTopbar() {
  const titles = { dashboard: 'Dashboard', workflows: 'Workflows', runs: 'Run History', integrations: 'Integrations', templates: 'Templates', settings: 'Settings', 'run-detail': 'Run Details' }
  const actions = {
    dashboard: \`<button class="btn btn-primary btn-sm" onclick="navigate('builder')"><i class="fas fa-plus"></i> New Workflow</button>\`,
    workflows: \`<button class="btn btn-primary btn-sm" onclick="navigate('builder')"><i class="fas fa-plus"></i> New Workflow</button>\`,
    templates: \`<div class="search-wrap"><i class="fas fa-search"></i><input class="input search-input" id="template-search" placeholder="Search templates..." style="width:220px" oninput="filterTemplates(this.value)"/></div>\`,
    runs: \`<div class="search-wrap"><i class="fas fa-search"></i><input class="input search-input" id="run-search" placeholder="Search runs..." style="width:220px"/></div>\`,
    'run-detail': \`<button class="btn btn-ghost btn-sm" onclick="navigate('runs')"><i class="fas fa-arrow-left"></i> Back to Runs</button>\`,
  }
  return \`
    <div class="topbar">
      <h1 style="font-size:15px;font-weight:600;color:var(--text);margin:0">\${titles[state.view] || state.view}</h1>
      <div style="margin-left:auto;display:flex;align-items:center;gap:8px">
        \${actions[state.view] || ''}
        <button class="btn btn-ghost btn-icon btn-sm" onclick="toggleCmdPalette()" data-tip="Command Palette (⌘K)"><i class="fas fa-magnifying-glass" style="color:var(--text-3)"></i></button>
        <div style="position:relative">
          <div id="live-indicator" style="display:flex;align-items:center;gap:5px;padding:4px 10px;border-radius:20px;background:rgba(34,197,94,0.1);font-size:11px;color:var(--success);border:1px solid rgba(34,197,94,0.2)">
            <div class="status-dot" style="background:var(--success);width:6px;height:6px;animation:pulse 2s infinite"></div>Live
          </div>
        </div>
      </div>
    </div>
  \`
}

async function renderPage() {
  let html = ''
  switch (state.view) {
    case 'dashboard': html = await renderDashboard(); break
    case 'workflows': html = await renderWorkflows(); break
    case 'runs': html = await renderRuns(); break
    case 'run-detail': html = await renderRunDetail(); break
    case 'integrations': html = await renderIntegrations(); break
    case 'templates': html = await renderTemplates(); break
    case 'settings': html = await renderSettings(); break
    default: html = await renderDashboard()
  }
  return \`<div class="page fade-in" id="page-content">\${html}</div>\`
}

// ================================================================
// AUTH PAGES
// ================================================================
function renderLoginPage() {
  return \`
  <div class="auth-page">
    <div style="width:100%;max-width:420px;padding:20px">
      <div style="text-align:center;margin-bottom:32px">
        <div style="display:inline-flex;align-items:center;gap:10px;margin-bottom:12px">
          <div style="width:36px;height:36px;background:var(--primary);border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:white">FG</div>
          <span style="font-size:20px;font-weight:700;color:var(--text)">FlowGraph</span>
        </div>
        <div style="font-size:24px;font-weight:700;color:var(--text);margin-bottom:6px">Welcome back</div>
        <div style="font-size:14px;color:var(--text-3)">Sign in to your automation workspace</div>
      </div>
      <div class="auth-card">
        <div style="margin-bottom:16px">
          <div class="input-label">Email address</div>
          <input id="login-email" class="input" type="email" placeholder="you@company.com" value="demo@flowgraph.io"/>
        </div>
        <div style="margin-bottom:20px">
          <div class="input-label">Password</div>
          <input id="login-password" class="input" type="password" placeholder="••••••••" value="demo123"/>
        </div>
        <button id="login-btn" class="btn btn-primary" style="width:100%;justify-content:center;padding:11px" onclick="handleLogin()">
          <i class="fas fa-sign-in-alt"></i> Sign In
        </button>
        <div style="text-align:center;margin-top:16px;font-size:13px;color:var(--text-3)">
          Don't have an account? <a href="#" onclick="navigate('register')" style="color:var(--primary-3);text-decoration:none">Sign up free</a>
        </div>
        <hr class="divider"/>
        <div style="padding:10px;background:var(--bg-3);border-radius:7px;font-size:12px;color:var(--text-3)">
          <i class="fas fa-circle-info" style="color:var(--info);margin-right:6px"></i>
          Demo credentials pre-filled. Click <strong style="color:var(--text-2)">Sign In</strong> to try the platform.
        </div>
      </div>
    </div>
  </div>\`
}

function renderRegisterPage() {
  return \`
  <div class="auth-page">
    <div style="width:100%;max-width:420px;padding:20px">
      <div style="text-align:center;margin-bottom:32px">
        <div style="display:inline-flex;align-items:center;gap:10px;margin-bottom:12px">
          <div style="width:36px;height:36px;background:var(--primary);border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:white">FG</div>
          <span style="font-size:20px;font-weight:700;color:var(--text)">FlowGraph</span>
        </div>
        <div style="font-size:24px;font-weight:700;color:var(--text);margin-bottom:6px">Create account</div>
        <div style="font-size:14px;color:var(--text-3)">Start automating in minutes — free forever</div>
      </div>
      <div class="auth-card">
        <div style="margin-bottom:14px">
          <div class="input-label">Full name</div>
          <input id="reg-name" class="input" type="text" placeholder="Alex Johnson"/>
        </div>
        <div style="margin-bottom:14px">
          <div class="input-label">Email address</div>
          <input id="reg-email" class="input" type="email" placeholder="you@company.com"/>
        </div>
        <div style="margin-bottom:20px">
          <div class="input-label">Password <span style="color:var(--text-3)">(min. 6 characters)</span></div>
          <input id="reg-password" class="input" type="password" placeholder="••••••••"/>
        </div>
        <button id="reg-btn" class="btn btn-primary" style="width:100%;justify-content:center;padding:11px" onclick="handleRegister()">
          <i class="fas fa-rocket"></i> Create Account
        </button>
        <div style="text-align:center;margin-top:16px;font-size:13px;color:var(--text-3)">
          Already have an account? <a href="#" onclick="navigate('login')" style="color:var(--primary-3);text-decoration:none">Sign in</a>
        </div>
        <hr class="divider"/>
        <div style="padding:10px;background:var(--bg-3);border-radius:7px;font-size:12px;color:var(--text-3)">
          <i class="fas fa-shield-halved" style="color:var(--success);margin-right:6px"></i>
          Free plan: 3 workflows, 50 runs/month. No credit card required.
        </div>
      </div>
    </div>
  </div>\`
}

function attachAuthHandlers() {
  document.getElementById('login-password')?.addEventListener('keydown', e => { if (e.key === 'Enter') handleLogin() })
  document.getElementById('reg-password')?.addEventListener('keydown', e => { if (e.key === 'Enter') handleRegister() })
}

function handleLogin() {
  const email = document.getElementById('login-email')?.value?.trim()
  const password = document.getElementById('login-password')?.value
  if (!email || !password) return toast('Please fill all fields', 'error')
  const btn = document.getElementById('login-btn')
  btn.innerHTML = '<i class="fas fa-spinner spin"></i> Signing in...'
  btn.disabled = true
  login(email, password).finally(() => { if (btn) { btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> Sign In'; btn.disabled = false } })
}

function handleRegister() {
  const name = document.getElementById('reg-name')?.value?.trim()
  const email = document.getElementById('reg-email')?.value?.trim()
  const password = document.getElementById('reg-password')?.value
  if (!name || !email || !password) return toast('Please fill all fields', 'error')
  const btn = document.getElementById('reg-btn')
  btn.innerHTML = '<i class="fas fa-spinner spin"></i> Creating...'
  btn.disabled = true
  register(email, name, password).finally(() => { if (btn) { btn.innerHTML = '<i class="fas fa-rocket"></i> Create Account'; btn.disabled = false } })
}

// ================================================================
// DASHBOARD
// ================================================================
let _dashData = null
async function renderDashboard() {
  // Load stats
  const [statsRes, runsRes] = await Promise.all([
    api.get('/stats').catch(() => ({ data: {} })),
    api.get('/runs').catch(() => ({ data: { runs: [] } }))
  ])
  const stats = statsRes.data
  const recentRuns = (runsRes.data.runs || []).slice(0, 6)
  _dashData = { stats, recentRuns }

  const last7 = stats.last7Days || []
  const maxRuns = Math.max(...last7.map(d => d.runs), 1)

  return \`
    <!-- Stats Row -->
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:24px">
      \${[
        { label: 'Total Runs', value: stats.totalRuns || 0, icon: 'fa-play', color: 'var(--primary)', change: '+12%', up: true },
        { label: 'Success Rate', value: (stats.successRate || 0) + '%', icon: 'fa-check-circle', color: 'var(--success)', change: '+2.1%', up: true },
        { label: 'Avg Duration', value: stats.avgDuration ? (stats.avgDuration/1000).toFixed(1) + 's' : '0s', icon: 'fa-clock', color: 'var(--info)', change: '-0.3s', up: true },
        { label: 'Active Flows', value: stats.activeWorkflows || 0, icon: 'fa-bolt', color: 'var(--warning)', change: 'Stable', up: true },
      ].map(s => \`
        <div class="stat-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
            <div style="width:36px;height:36px;border-radius:9px;background:rgba(99,102,241,0.1);display:flex;align-items:center;justify-content:center">
              <i class="fas \${s.icon}" style="color:\${s.color};font-size:14px"></i>
            </div>
            <span class="stat-change \${s.up ? 'stat-up' : 'stat-down'}">\${s.change}</span>
          </div>
          <div class="stat-value">\${s.value}</div>
          <div class="stat-label">\${s.label}</div>
        </div>
      \`).join('')}
    </div>

    <div style="display:grid;grid-template-columns:1fr 340px;gap:16px;margin-bottom:16px">
      <!-- Chart -->
      <div class="card" style="padding:20px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
          <div>
            <div style="font-size:14px;font-weight:600">Run Activity</div>
            <div style="font-size:12px;color:var(--text-3)">Last 7 days</div>
          </div>
          <div style="display:flex;gap:12px;font-size:11px">
            <span style="display:flex;align-items:center;gap:4px;color:var(--text-3)"><span style="width:8px;height:8px;border-radius:2px;background:var(--primary);display:inline-block"></span>Success</span>
            <span style="display:flex;align-items:center;gap:4px;color:var(--text-3)"><span style="width:8px;height:8px;border-radius:2px;background:var(--danger);display:inline-block"></span>Failed</span>
          </div>
        </div>
        <div style="display:flex;align-items:flex-end;gap:8px;height:100px">
          \${last7.map(d => \`
            <div class="chart-col">
              <div style="display:flex;align-items:flex-end;gap:2px;height:80px">
                <div class="chart-bar" style="background:var(--primary);opacity:0.9;height:\${d.runs ? Math.max((d.success/maxRuns)*80,2) : 0}px" data-tip="\${d.success} success"></div>
                <div class="chart-bar" style="background:var(--danger);opacity:0.8;height:\${d.failed ? Math.max((d.failed/maxRuns)*80,2) : 0}px" data-tip="\${d.failed} failed"></div>
              </div>
              <div style="font-size:10px;color:var(--text-3)">\${d.date}</div>
            </div>
          \`).join('')}
        </div>
      </div>

      <!-- Top Workflows -->
      <div class="card" style="padding:20px">
        <div style="font-size:14px;font-weight:600;margin-bottom:14px">Top Workflows</div>
        <div style="display:flex;flex-direction:column;gap:10px">
          \${(stats.topWorkflows || []).map((w, i) => \`
            <div>
              <div style="display:flex;justify-content:space-between;margin-bottom:4px">
                <span style="font-size:12px;color:var(--text-2);truncate">\${w.name}</span>
                <span style="font-size:11px;color:var(--text-3)">\${w.successRate}%</span>
              </div>
              <div class="progress">
                <div class="progress-fill" style="width:\${w.successRate}%;background:\${parseFloat(w.successRate) > 90 ? 'var(--success)' : parseFloat(w.successRate) > 70 ? 'var(--warning)' : 'var(--danger)'}"></div>
              </div>
              <div style="font-size:10px;color:var(--text-3);margin-top:2px">\${w.runs} runs</div>
            </div>
          \`).join('')}
        </div>
      </div>
    </div>

    <!-- Recent Runs -->
    <div class="card" style="padding:20px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
        <div style="font-size:14px;font-weight:600">Recent Runs</div>
        <button class="btn btn-ghost btn-sm" onclick="navigate('runs')">View all <i class="fas fa-arrow-right" style="font-size:10px"></i></button>
      </div>
      \${recentRuns.length === 0 ? '<div class="empty-state"><i class="fas fa-history fa-2x"></i><div>No runs yet</div></div>' : \`
        <div>
          \${recentRuns.map(r => \`
            <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer" onclick="navigate('run-detail',null,{runId:'\${r.id}'})">
              <div class="status-dot \${r.status.toLowerCase()}"></div>
              <div style="flex:1;min-width:0">
                <div style="font-size:13px;font-weight:500;truncate">\${r.workflowName}</div>
                <div style="font-size:11px;color:var(--text-3)">\${dayjs(r.startedAt).fromNow()} · \${r.trigger}</div>
              </div>
              <span class="badge badge-\${r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' ? 'danger' : r.status === 'RUNNING' ? 'info' : 'gray'}">\${r.status}</span>
              \${r.duration ? \`<span style="font-size:11px;color:var(--text-3)">\${(r.duration/1000).toFixed(1)}s</span>\` : ''}
            </div>
          \`).join('')}
        </div>
      \`}
    </div>
  \`
}

// ================================================================
// WORKFLOWS LIST
// ================================================================
let _workflows = []
async function renderWorkflows() {
  const { data } = await api.get('/workflows')
  _workflows = data.workflows || []
  const triggerIcons = { SCHEDULE: 'fa-clock', WEBHOOK: 'fa-link', MANUAL: 'fa-hand-pointer', EXTENSION_BROWSER: 'fa-chrome', EXTENSION_VSCODE: 'fa-code', API: 'fa-bolt' }
  return \`
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">
      \${_workflows.map(wf => \`
        <div class="card card-hover" style="padding:20px" onclick="navigate('builder',null,{workflowId:'\${wf.id}'})">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:12px">
            <div style="flex:1;min-width:0">
              <div style="font-size:14px;font-weight:600;color:var(--text);margin-bottom:4px;truncate">\${wf.name}</div>
              <div style="font-size:12px;color:var(--text-3);margin-bottom:8px">\${wf.description || 'No description'}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;margin-left:10px">
              <button class="btn btn-ghost btn-icon btn-xs" onclick="event.stopPropagation();runWorkflow('\${wf.id}','\${wf.name}')" data-tip="Run now"><i class="fas fa-play" style="font-size:11px;color:var(--success)"></i></button>
              <button class="btn btn-ghost btn-icon btn-xs" onclick="event.stopPropagation();deleteWorkflow('\${wf.id}','\${wf.name}')" data-tip="Delete"><i class="fas fa-trash" style="font-size:11px;color:var(--danger)"></i></button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="badge badge-\${wf.isActive ? 'success' : 'gray'}">\${wf.isActive ? '● Active' : '○ Inactive'}</span>
            <span class="badge badge-gray"><i class="fas \${triggerIcons[wf.triggerType] || 'fa-bolt'}" style="font-size:9px"></i> \${wf.triggerType}</span>
            <span class="badge badge-gray">v\${wf.version}</span>
          </div>
          <div style="display:flex;gap:16px;margin-top:12px;font-size:11px;color:var(--text-3)">
            <span><i class="fas fa-play" style="margin-right:3px"></i>\${wf.runCount} runs</span>
            <span><i class="fas fa-check" style="margin-right:3px;color:var(--success)"></i>\${wf.successCount} success</span>
            <span style="margin-left:auto">\${wf.lastRunAt ? dayjs(wf.lastRunAt).fromNow() : 'Never run'}</span>
          </div>
        </div>
      \`).join('')}
      <!-- New workflow card -->
      <div class="card" style="padding:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:140px;cursor:pointer;border-style:dashed;border-color:var(--border-light);transition:all 0.2s" onclick="navigate('builder')">
        <div style="width:40px;height:40px;border-radius:50%;background:var(--surface-2);display:flex;align-items:center;justify-content:center">
          <i class="fas fa-plus" style="color:var(--text-3)"></i>
        </div>
        <div style="font-size:13px;color:var(--text-3)">New Workflow</div>
      </div>
    </div>
  \`
}

async function runWorkflow(id, name) {
  try {
    toast(\`Starting \${name}...\`, 'info')
    const { data } = await api.post(\`/workflows/\${id}/run\`)
    toast(\`Run \${data.id} started!\`, 'success')
    if (state.view !== 'dashboard') navigate('runs')
  } catch (err) { toast('Failed to run: ' + (err.response?.data?.error || err.message), 'error') }
}

async function deleteWorkflow(id, name) {
  showConfirmModal(\`Delete "\${name}"?\`, 'This action cannot be undone.', async () => {
    await api.delete(\`/workflows/\${id}\`)
    toast('Workflow deleted', 'success')
    render()
  })
}

// ================================================================
// RUNS
// ================================================================
let _runs = []
async function renderRuns() {
  const { data } = await api.get('/runs')
  _runs = data.runs || []
  const statusIcon = { COMPLETED: 'fa-check-circle', FAILED: 'fa-times-circle', RUNNING: 'fa-spinner spin', PENDING: 'fa-clock', CANCELLED: 'fa-ban' }
  const statusColor = { COMPLETED: 'var(--success)', FAILED: 'var(--danger)', RUNNING: 'var(--info)', PENDING: 'var(--text-3)', CANCELLED: 'var(--text-3)' }
  return \`
    <div class="card" style="overflow:hidden">
      <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px">
        <span style="font-size:13px;color:var(--text-3)">\${_runs.length} runs total</span>
        <div style="display:flex;gap:6px;margin-left:auto">
          \${['ALL','COMPLETED','FAILED','RUNNING'].map(s => \`<button class="btn btn-ghost btn-xs" onclick="filterRuns('\${s}')">\${s}</button>\`).join('')}
        </div>
      </div>
      <div id="runs-list">
        \${_runs.length === 0 ? '<div class="empty-state"><i class="fas fa-history fa-2x"></i><div>No runs yet</div><button class="btn btn-primary" onclick="navigate(\'workflows\')">View Workflows</button></div>' : _runs.map(r => \`
          <div class="table-row" style="display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--border);cursor:pointer;transition:background 0.1s" onmouseenter="this.style.background='var(--surface-2)'" onmouseleave="this.style.background=''" onclick="navigate('run-detail',null,{runId:'\${r.id}'})">
            <i class="fas \${statusIcon[r.status]}" style="color:\${statusColor[r.status]};font-size:14px;width:16px;text-align:center"></i>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px;font-weight:500;truncate">\${r.workflowName}</div>
              <div style="font-size:11px;color:var(--text-3)">ID: \${r.id} · \${r.trigger}</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:12px;color:var(--text-2)">\${dayjs(r.startedAt).fromNow()}</div>
              \${r.duration ? \`<div style="font-size:11px;color:var(--text-3)">\${(r.duration/1000).toFixed(1)}s</div>\` : ''}
            </div>
            <span class="badge badge-\${r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' ? 'danger' : r.status === 'RUNNING' ? 'info' : 'gray'}" style="flex-shrink:0">\${r.status}</span>
            \${r.status === 'FAILED' ? \`<button class="btn btn-ghost btn-xs" onclick="event.stopPropagation();retryRun('\${r.id}')" data-tip="Retry"><i class="fas fa-redo" style="font-size:11px"></i></button>\` : ''}
          </div>
        \`).join('')}
      </div>
    </div>
  \`
}

async function retryRun(id) {
  try {
    await api.post(\`/runs/\${id}/retry\`)
    toast('Run retried!', 'success')
    setTimeout(render, 500)
  } catch (err) { toast('Retry failed', 'error') }
}

function filterRuns(status) {
  const list = document.getElementById('runs-list')
  if (!list) return
  list.querySelectorAll('.table-row').forEach(row => {
    const badge = row.querySelector('.badge')
    const rowStatus = badge ? badge.textContent.trim() : ''
    row.style.display = (status === 'ALL' || rowStatus === status) ? '' : 'none'
  })
}

// ================================================================
// RUN DETAIL
// ================================================================
async function renderRunDetail() {
  const runId = state.data.runId
  if (!runId) return '<div class="empty-state">No run selected</div>'
  const { data: run } = await api.get(\`/runs/\${runId}\`).catch(() => ({ data: null }))
  if (!run) return '<div class="empty-state"><i class="fas fa-exclamation-triangle"></i><div>Run not found</div></div>'

  const stepColors = { COMPLETED: 'var(--success)', FAILED: 'var(--danger)', RUNNING: 'var(--info)', PENDING: 'var(--text-3)', SKIPPED: 'var(--text-3)' }
  const stepIcons = { COMPLETED: 'fa-check', FAILED: 'fa-times', RUNNING: 'fa-spinner spin', PENDING: 'fa-clock', SKIPPED: 'fa-forward' }
  return \`
    <div style="display:grid;grid-template-columns:1fr 320px;gap:16px">
      <!-- Left: Timeline -->
      <div>
        <div class="card" style="padding:20px;margin-bottom:14px">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
            <span class="badge badge-\${run.status === 'COMPLETED' ? 'success' : run.status === 'FAILED' ? 'danger' : run.status === 'RUNNING' ? 'info' : 'gray'}" style="font-size:12px">\${run.status}</span>
            <span style="font-size:14px;font-weight:600">\${run.workflowName}</span>
            <span style="margin-left:auto;font-size:12px;color:var(--text-3)">\${dayjs(run.startedAt).fromNow()}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;font-size:12px">
            \${[
              ['Run ID', run.id],
              ['Trigger', run.trigger],
              ['Duration', run.duration ? (run.duration/1000).toFixed(1)+'s' : 'Running...'],
              ['Steps', run.steps.length + ' steps'],
            ].map(([k,v]) => \`<div><div style="color:var(--text-3);margin-bottom:2px">\${k}</div><div style="font-weight:500">\${v}</div></div>\`).join('')}
          </div>
        </div>

        <!-- Steps Timeline -->
        <div class="card" style="padding:20px">
          <div style="font-size:13px;font-weight:600;margin-bottom:16px">Execution Steps</div>
          <div class="timeline">
            \${run.steps.map((step, i) => \`
              <div class="timeline-item">
                <div class="timeline-dot" style="background:\${stepColors[step.status]}22;color:\${stepColors[step.status]};border:1.5px solid \${stepColors[step.status]}">
                  <i class="fas \${stepIcons[step.status]}" style="font-size:7px"></i>
                </div>
                <div style="flex:1;min-width:0">
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                    <span style="font-size:13px;font-weight:500">\${step.nodeName}</span>
                    <span style="font-size:11px;color:var(--text-3)">\${step.duration ? (step.duration/1000).toFixed(2)+'s' : ''}</span>
                  </div>
                  \${step.error ? \`<div style="font-size:12px;color:var(--danger);background:rgba(239,68,68,0.08);padding:6px 10px;border-radius:6px;margin-bottom:6px;border:1px solid rgba(239,68,68,0.2)">\${step.error}</div>\` : ''}
                  \${step.logs.length > 0 ? \`
                    <div style="background:var(--bg-3);border-radius:6px;padding:8px 0;margin-bottom:6px;border:1px solid var(--border)">
                      \${step.logs.map(l => \`<div class="log-line log-\${l.level}"><span style="color:var(--text-3);margin-right:8px">\${dayjs(l.timestamp).format('HH:mm:ss.SSS')}</span>\${l.message}</div>\`).join('')}
                    </div>
                  \` : ''}
                  \${step.output ? \`<details style="font-size:11px"><summary style="cursor:pointer;color:var(--text-3);margin-bottom:4px">Output</summary><pre style="background:var(--bg-3);padding:8px;border-radius:6px;font-family:'JetBrains Mono',monospace;font-size:11px;overflow-x:auto;border:1px solid var(--border)">\${JSON.stringify(step.output, null, 2)}</pre></details>\` : ''}
                </div>
              </div>
            \`).join('')}
          </div>
        </div>
      </div>

      <!-- Right: I/O Inspector -->
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card" style="padding:16px">
          <div style="font-size:13px;font-weight:600;margin-bottom:12px">Input</div>
          <pre style="font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--text-2);background:var(--bg-3);padding:10px;border-radius:6px;overflow-x:auto;border:1px solid var(--border)">\${JSON.stringify(run.input, null, 2)}</pre>
        </div>
        <div class="card" style="padding:16px">
          <div style="font-size:13px;font-weight:600;margin-bottom:12px">Output</div>
          <pre style="font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--text-2);background:var(--bg-3);padding:10px;border-radius:6px;overflow-x:auto;border:1px solid var(--border)">\${run.output ? JSON.stringify(run.output, null, 2) : '(running...)'}</pre>
        </div>
        <div class="card" style="padding:16px">
          <div style="font-size:13px;font-weight:600;margin-bottom:12px">Actions</div>
          <div style="display:flex;flex-direction:column;gap:8px">
            \${run.status === 'FAILED' ? \`<button class="btn btn-success" onclick="retryRun('\${run.id}')"><i class="fas fa-redo"></i> Retry Run</button>\` : ''}
            <button class="btn btn-ghost" onclick="navigate('builder',null,{workflowId:'\${run.workflowId}'})"><i class="fas fa-edit"></i> Edit Workflow</button>
          </div>
        </div>
      </div>
    </div>
  \`
}

// ================================================================
// INTEGRATIONS
// ================================================================
const SERVICES = [
  { id: 'notion', name: 'Notion', icon: 'fa-book', color: '#ffffff', desc: 'Databases, pages, blocks' },
  { id: 'google', name: 'Google', icon: 'fa-google', color: '#4285F4', desc: 'Drive, Gmail, Calendar, Sheets' },
  { id: 'github', name: 'GitHub', icon: 'fa-github', color: '#ffffff', desc: 'Repos, PRs, Issues, Actions' },
  { id: 'slack', name: 'Slack', icon: 'fa-slack', color: '#4A154B', desc: 'Messages, channels, bots' },
  { id: 'stripe', name: 'Stripe', icon: 'fa-credit-card', color: '#635BFF', desc: 'Payments, subscriptions, events' },
  { id: 'airtable', name: 'Airtable', icon: 'fa-table', color: '#FCB400', desc: 'Bases, tables, records' },
  { id: 'linear', name: 'Linear', icon: 'fa-circle-dot', color: '#5E6AD2', desc: 'Issues, projects, cycles' },
  { id: 'sendgrid', name: 'SendGrid', icon: 'fa-envelope', color: '#00B4E3', desc: 'Email delivery, templates' },
  { id: 'hubspot', name: 'HubSpot', icon: 'fa-building', color: '#FF7A59', desc: 'CRM, contacts, deals' },
]

let _credentials = []
async function renderIntegrations() {
  const { data } = await api.get('/credentials')
  _credentials = data.credentials || []

  const connectedIds = new Set(_credentials.filter(c => c.status === 'connected').map(c => c.service))
  return \`
    <!-- Connected -->
    \${_credentials.length > 0 ? \`
      <div style="margin-bottom:24px">
        <h3 style="font-size:13px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px">Connected</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">
          \${_credentials.map(c => {
            const svc = SERVICES.find(s => s.id === c.service) || { name: c.service, icon: 'fa-plug', color: '#666' }
            return \`
              <div class="integration-card \${c.status === 'connected' ? 'connected' : ''}">
                <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
                  <div style="width:36px;height:36px;border-radius:9px;background:#ffffff12;display:flex;align-items:center;justify-content:center">
                    <i class="fab \${svc.icon} fa-fw" style="color:\${svc.color};font-size:16px"></i>
                  </div>
                  <div style="flex:1">
                    <div style="font-size:13px;font-weight:600">\${c.displayName}</div>
                    <div style="font-size:11px;color:var(--text-3)">\${c.scopes.join(', ')}</div>
                  </div>
                  <span class="badge badge-\${c.status === 'connected' ? 'success' : 'danger'}">\${c.status}</span>
                </div>
                <div style="font-size:11px;color:var(--text-3);margin-bottom:12px">
                  \${c.expiresAt ? \`Expires: \${dayjs(c.expiresAt).fromNow()}\` : 'No expiry'}
                  \${c.lastUsed ? \` · Used \${dayjs(c.lastUsed).fromNow()}\` : ''}
                </div>
                <div style="display:flex;gap:8px">
                  \${c.status === 'expired' ? \`<button class="btn btn-success btn-sm" onclick="reconnectService('\${c.service}','\${c.id}')"><i class="fas fa-rotate"></i> Reconnect</button>\` : ''}
                  <button class="btn btn-danger btn-sm" onclick="disconnectService('\${c.id}','\${c.displayName}')"><i class="fas fa-unlink"></i> Disconnect</button>
                </div>
              </div>
            \`
          }).join('')}
        </div>
      </div>
    \` : ''}

    <!-- Available -->
    <div>
      <h3 style="font-size:13px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px">Available Integrations</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px">
        \${SERVICES.filter(s => !connectedIds.has(s.id)).map(s => \`
          <div class="integration-card" style="cursor:pointer" onclick="connectService('\${s.id}')">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px">
              <div style="width:36px;height:36px;border-radius:9px;background:#ffffff10;display:flex;align-items:center;justify-content:center">
                <i class="fab \${s.icon} fa-fw" style="color:\${s.color};font-size:16px"></i>
              </div>
              <div>
                <div style="font-size:13px;font-weight:600">\${s.name}</div>
              </div>
            </div>
            <div style="font-size:12px;color:var(--text-3);margin-bottom:12px">\${s.desc}</div>
            <button class="btn btn-secondary btn-sm" style="width:100%;justify-content:center"><i class="fas fa-plus"></i> Connect</button>
          </div>
        \`).join('')}
      </div>
    </div>
  \`
}

async function connectService(serviceId) {
  toast(\`Connecting \${serviceId}...\`, 'info')
  // In production: OAuth flow. Here: mock connect
  await api.post('/credentials/mock-connect', { service: serviceId })
  toast(\`\${serviceId} connected successfully!\`, 'success')
  render()
}

async function reconnectService(service, credId) {
  await disconnectService(credId, service, true)
  await connectService(service)
}

async function disconnectService(id, name, silent = false) {
  if (!silent) {
    showConfirmModal(\`Disconnect "\${name}"?\`, 'Workflows using this integration may fail.', async () => {
      await api.delete(\`/credentials/\${id}\`)
      toast('Disconnected', 'info')
      render()
    })
    return
  }
  await api.delete(\`/credentials/\${id}\`)
}

// ================================================================
// TEMPLATES
// ================================================================
let _allTemplates = []
async function renderTemplates() {
  const { data } = await api.get('/templates')
  _allTemplates = data.templates || []
  return renderTemplateGrid(_allTemplates)
}

function renderTemplateGrid(templates) {
  const categories = [...new Set(templates.map(t => t.category))]
  return \`
    <div style="margin-bottom:16px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-secondary btn-sm" onclick="filterTemplates('')">All</button>
      \${categories.map(c => \`<button class="btn btn-ghost btn-sm" onclick="filterTemplates('\${c}')">\${c}</button>\`).join('')}
    </div>
    <div id="template-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">
      \${templates.map(t => \`
        <div class="template-card" onclick="useTemplate('\${t.id}','\${t.name}')">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
            <div style="width:40px;height:40px;border-radius:10px;background:var(--primary-glow);display:flex;align-items:center;justify-content:center;font-size:20px">\${t.emoji}</div>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px;font-weight:600;truncate">\${t.name}</div>
              <div style="font-size:11px;color:var(--text-3)">\${t.category} · by \${t.author}</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:12px;font-weight:600;color:var(--warning)">★ \${t.rating}</div>
              <div style="font-size:10px;color:var(--text-3)">\${t.uses.toLocaleString()} uses</div>
            </div>
          </div>
          <div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.5">\${t.description}</div>
          <div style="font-size:11px;color:var(--text-3);margin-bottom:12px;font-family:'JetBrains Mono',monospace;background:var(--bg-3);padding:6px 10px;border-radius:5px">\${t.preview}</div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            \${t.tags.slice(0,3).map(tag => \`<span class="badge badge-gray">\${tag}</span>\`).join('')}
            <button class="btn btn-primary btn-xs" style="margin-left:auto" onclick="event.stopPropagation();useTemplate('\${t.id}','\${t.name}')"><i class="fas fa-rocket"></i> Use Template</button>
          </div>
        </div>
      \`).join('')}
    </div>
  \`
}

function filterTemplates(category) {
  const filtered = category ? _allTemplates.filter(t => t.category === category || t.name.toLowerCase().includes(category.toLowerCase()) || t.tags.some(tag => tag.toLowerCase().includes(category.toLowerCase()))) : _allTemplates
  const grid = document.getElementById('template-grid')
  if (grid) grid.outerHTML = \`<div id="template-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">\${filtered.map(t => \`<div class="template-card" onclick="useTemplate('\${t.id}','\${t.name}')"><div style="display:flex;align-items:center;gap:10px;margin-bottom:10px"><div style="width:40px;height:40px;border-radius:10px;background:var(--primary-glow);display:flex;align-items:center;justify-content:center;font-size:20px">\${t.emoji}</div><div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;truncate">\${t.name}</div><div style="font-size:11px;color:var(--text-3)">\${t.category} · by \${t.author}</div></div><div style="text-align:right;flex-shrink:0"><div style="font-size:12px;font-weight:600;color:var(--warning)">★ \${t.rating}</div><div style="font-size:10px;color:var(--text-3)">\${t.uses.toLocaleString()} uses</div></div></div><div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.5">\${t.description}</div><div style="font-size:11px;color:var(--text-3);margin-bottom:12px;font-family:'JetBrains Mono',monospace;background:var(--bg-3);padding:6px 10px;border-radius:5px">\${t.preview}</div><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">\${t.tags.slice(0,3).map(tag=>\`<span class="badge badge-gray">\${tag}</span>\`).join('')}<button class="btn btn-primary btn-xs" style="margin-left:auto" onclick="event.stopPropagation();useTemplate('\${t.id}','\${t.name}')"><i class="fas fa-rocket"></i> Use</button></div></div>\`).join('')}</div>\`
  // Simpler: re-render whole page section
  const tempSection = document.querySelector('.page')
  if (tempSection && !grid) { render(); return }
}

async function useTemplate(id, name) {
  try {
    toast(\`Importing "\${name}"...\`, 'info')
    const { data } = await api.post(\`/templates/\${id}/use\`)
    toast(data.message || 'Template imported!', 'success')
    showConfirmModal('Template Imported!', \`"\${name}" workflow created. Open in Builder?\`, () => navigate('builder', null, { workflowId: data.workflow.id }), 'Open Builder', 'Close')
  } catch (err) { toast('Import failed', 'error') }
}

// ================================================================
// SETTINGS
// ================================================================
async function renderSettings() {
  const u = state.user
  return \`
    <div style="max-width:680px">
      <!-- Profile -->
      <div class="card" style="padding:24px;margin-bottom:14px">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Profile</h3>
        <div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">
          <div class="avatar avatar-xl" style="font-size:20px">\${u.avatar}</div>
          <div>
            <div style="font-size:16px;font-weight:600">\${u.name}</div>
            <div style="font-size:13px;color:var(--text-3)">\${u.email}</div>
            <span class="badge badge-primary" style="margin-top:6px">\${u.plan} Plan</span>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div><div class="input-label">Full Name</div><input class="input" value="\${u.name}"/></div>
          <div><div class="input-label">Email</div><input class="input" value="\${u.email}" type="email"/></div>
        </div>
        <div style="margin-top:12px"><div class="input-label">New Password <span style="color:var(--text-3)">(leave blank to keep current)</span></div><input class="input" type="password" placeholder="••••••••"/></div>
        <button class="btn btn-primary btn-sm" style="margin-top:14px" onclick="toast('Profile saved!','success')"><i class="fas fa-check"></i> Save Changes</button>
      </div>

      <!-- Extension Tokens -->
      <div class="card" style="padding:24px;margin-bottom:14px">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Extension Tokens</h3>
        <div style="background:var(--bg-3);border:1px solid var(--border);border-radius:8px;padding:14px">
          <div style="font-size:12px;color:var(--text-3);margin-bottom:6px">Extension Auth Token (Chrome + VS Code)</div>
          <div style="display:flex;align-items:center;gap:10px">
            <code style="font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--primary-3);flex:1">\${u.extensionToken || 'ext_' + u.id + '_token'}</code>
            <button class="btn btn-ghost btn-xs" onclick="copyToken()"><i class="fas fa-copy"></i> Copy</button>
          </div>
        </div>
        <div style="margin-top:12px;font-size:12px;color:var(--text-3)"><i class="fas fa-info-circle" style="color:var(--info);margin-right:6px"></i>Use this token in the Chrome or VS Code extension to link to your account.</div>
      </div>

      <!-- Extensions -->
      <div class="card" style="padding:24px;margin-bottom:14px">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Browser & IDE Extensions</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          \${[
            { name: 'Chrome Extension', icon: 'fa-chrome', iconClass: 'fab', color: '#4285F4', desc: 'Manifest V3 · Browser automation triggers', badge: 'v1.2.0' },
            { name: 'VS Code Extension', icon: 'fa-code', iconClass: 'fas', color: '#007ACC', desc: 'Extension API · IDE workflow triggers', badge: 'v0.9.1' },
            { name: 'Firefox Extension', icon: 'fa-firefox', iconClass: 'fab', color: '#FF7139', desc: 'Manifest V3 · Same as Chrome extension', badge: 'Beta' },
            { name: 'CLI Tool', icon: 'fa-terminal', iconClass: 'fas', color: '#22c55e', desc: 'npm install -g @flowgraph/cli', badge: 'v1.0.0' },
          ].map(e => \`
            <div style="border:1px solid var(--border);border-radius:9px;padding:16px">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
                <div style="width:36px;height:36px;border-radius:8px;background:#ffffff10;display:flex;align-items:center;justify-content:center">
                  <i class="\${e.iconClass} \${e.icon}" style="color:\${e.color};font-size:18px"></i>
                </div>
                <div>
                  <div style="font-size:13px;font-weight:600">\${e.name}</div>
                  <span class="badge badge-gray" style="font-size:9px">\${e.badge}</span>
                </div>
              </div>
              <div style="font-size:11px;color:var(--text-3);margin-bottom:10px">\${e.desc}</div>
              <button class="btn btn-secondary btn-xs" style="width:100%;justify-content:center" onclick="downloadExtension('\${e.name}')"><i class="fas fa-download"></i> Download</button>
            </div>
          \`).join('')}
        </div>
      </div>

      <!-- Subscription -->
      <div class="card" style="padding:24px">
        <h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Subscription</h3>
        <div style="display:flex;align-items:center;justify-content:space-between;padding:16px;background:var(--primary-glow);border:1px solid rgba(99,102,241,0.3);border-radius:9px;margin-bottom:14px">
          <div>
            <div style="font-size:16px;font-weight:700" class="gradient-text">\${u.plan} Plan</div>
            <div style="font-size:12px;color:var(--text-2);margin-top:2px">\${u.plan === 'PRO' ? 'Unlimited workflows · 10,000 runs/mo' : u.plan === 'BUSINESS' ? 'SSO + Audit Logs · Unlimited everything' : '3 workflows · 50 runs/mo'}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:20px;font-weight:700">\${u.plan === 'PRO' ? '$12' : u.plan === 'BUSINESS' ? '$49' : 'Free'}<span style="font-size:12px;color:var(--text-3)">/mo</span></div>
            <button class="btn btn-ghost btn-xs" onclick="toast('Billing portal (production)','info')">Manage</button>
          </div>
        </div>
        \${u.plan === 'FREE' ? \`
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            \${[['Pro - $12/mo','Unlimited workflows','10k runs/mo','Priority queue','Custom webhooks'],['Business - $49/mo','Everything in Pro','SSO / SAML','Audit logs','Dedicated support']].map(([title,...features]) => \`
              <div style="border:1px solid var(--border);border-radius:9px;padding:14px;cursor:pointer;transition:all 0.2s" onmouseenter="this.style.borderColor='var(--primary)'" onmouseleave="this.style.borderColor='var(--border)'" onclick="toast('Upgrade flow (production)','info')">
                <div style="font-size:13px;font-weight:600;margin-bottom:10px">\${title}</div>
                \${features.map(f => \`<div style="font-size:12px;color:var(--text-2);margin-bottom:4px"><i class="fas fa-check" style="color:var(--success);margin-right:6px;font-size:10px"></i>\${f}</div>\`).join('')}
                <button class="btn btn-primary btn-sm" style="width:100%;justify-content:center;margin-top:10px">Upgrade</button>
              </div>
            \`).join('')}
          </div>
        \` : ''}
      </div>
    </div>
  \`
}

function copyToken() {
  navigator.clipboard.writeText(state.user?.extensionToken || '').then(() => toast('Token copied!', 'success'))
}

function downloadExtension(name) {
  toast(\`Preparing \${name} download...\`, 'info')
  setTimeout(() => {
    // In production: serve actual extension packages
    const content = name.includes('VS Code') ? generateVSCodeExtension() : generateChromeExtension()
    const blob = new Blob([content], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name.includes('VS Code') ? 'flowgraph-vscode-extension.json' : name.includes('CLI') ? 'flowgraph-cli.sh' : 'flowgraph-chrome-manifest.json'
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast(\`\${name} downloaded!\`, 'success')
  }, 800)
}

function generateChromeExtension() {
  return JSON.stringify({
    manifest_version: 3,
    name: "FlowGraph",
    version: "1.2.0",
    description: "Visual automation platform - trigger workflows from your browser",
    permissions: ["activeTab", "storage", "contextMenus", "notifications"],
    host_permissions: ["https://*/*"],
    background: { service_worker: "background.js" },
    action: { default_popup: "popup.html", default_title: "FlowGraph" },
    content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"] }],
    icons: { "16": "icon16.png", "48": "icon48.png", "128": "icon128.png" }
  }, null, 2)
}

function generateVSCodeExtension() {
  return JSON.stringify({
    name: "flowgraph-vscode",
    displayName: "FlowGraph",
    description: "Trigger FlowGraph workflows from VS Code",
    version: "0.9.1",
    engines: { vscode: "^1.85.0" },
    categories: ["Other"],
    activationEvents: ["onStartupFinished"],
    main: "./out/extension.js",
    contributes: {
      commands: [
        { command: "flowgraph.triggerWorkflow", title: "FlowGraph: Trigger Workflow" },
        { command: "flowgraph.openDashboard", title: "FlowGraph: Open Dashboard" },
        { command: "flowgraph.pushToGitHub", title: "FlowGraph: Push to GitHub" }
      ],
      configuration: {
        title: "FlowGraph",
        properties: {
          "flowgraph.token": { type: "string", description: "Your FlowGraph extension token" },
          "flowgraph.workspace": { type: "string", description: "Default workspace ID" }
        }
      }
    }
  }, null, 2)
}

// ================================================================
// WORKFLOW BUILDER
// ================================================================
let _canvasWf = null
const nodeColors = {
  trigger: { header: 'linear-gradient(135deg, #1a1040, #2d1b6e)', text: '#c4b5fd', border: '#4c1d95' },
  action: { header: 'linear-gradient(135deg, #0c2240, #1e3a6e)', text: '#93c5fd', border: '#1e40af' },
  condition: { header: 'linear-gradient(135deg, #182400, #2d4100)', text: '#a3e635', border: '#3d6b00' },
  transform: { header: 'linear-gradient(135deg, #1a1000, #3b2800)', text: '#fbbf24', border: '#78350f' },
  delay: { header: 'linear-gradient(135deg, #1a0030, #38006e)', text: '#d8b4fe', border: '#6b21a8' },
}
const nodeTypeIcons = { trigger: 'fa-bolt', action: 'fa-play', condition: 'fa-code-branch', transform: 'fa-shuffle', delay: 'fa-clock' }

function renderBuilderPage() {
  const bs = state.builderState
  const nodes = bs.nodes
  const selectedNode = nodes.find(n => n.id === bs.selectedNodeId)
  return \`
    <div style="display:flex;height:100vh;overflow:hidden;background:var(--bg)">
      <!-- Sidebar: Palette -->
      <div style="width:200px;background:var(--bg-2);border-right:1px solid var(--border);display:flex;flex-direction:column;flex-shrink:0;overflow:hidden">
        <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
          <button class="btn btn-ghost btn-sm" onclick="navigate('workflows')"><i class="fas fa-arrow-left" style="font-size:11px"></i> Back</button>
          <button class="btn btn-primary btn-sm" onclick="saveBuilderWorkflow()"><i class="fas fa-save" style="font-size:11px"></i> Save</button>
        </div>
        <div style="padding:10px;flex:1;overflow-y:auto">
          <div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:8px;padding:0 4px">Node Types</div>
          \${['trigger','action','condition','transform','delay'].map(type => {
            const c = nodeColors[type] || nodeColors.action
            return \`
              <div class="palette-item" draggable="true" ondragstart="onPaletteDragStart(event,'\${type}')" onclick="addNodeToCanvas('\${type}')">
                <div style="width:24px;height:24px;border-radius:6px;background:\${c.header};border:1px solid \${c.border};display:flex;align-items:center;justify-content:center;flex-shrink:0">
                  <i class="fas \${nodeTypeIcons[type]}" style="font-size:10px;color:\${c.text}"></i>
                </div>
                <span style="font-size:12px;text-transform:capitalize">\${type}</span>
              </div>
            \`
          }).join('')}
          <div style="border-top:1px solid var(--border);margin-top:10px;padding-top:10px">
            <div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:6px;padding:0 4px">Actions</div>
            <button class="btn btn-ghost btn-sm" style="width:100%;justify-content:flex-start" onclick="clearCanvas()"><i class="fas fa-trash" style="font-size:11px;width:16px"></i> Clear</button>
            \${_canvasWf ? \`<button class="btn btn-ghost btn-sm" style="width:100%;justify-content:flex-start" onclick="runWorkflow('\${_canvasWf.id}','\${_canvasWf.name}')"><i class="fas fa-play" style="font-size:11px;width:16px;color:var(--success)"></i> Run</button>\` : ''}
          </div>
          <div style="border-top:1px solid var(--border);margin-top:10px;padding-top:10px">
            <div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;padding:0 4px">Shortcuts</div>
            <div style="font-size:11px;color:var(--text-3);padding:0 4px;display:flex;flex-direction:column;gap:2px">
              <div><span class="kbd">⌘S</span> Save</div>
              <div><span class="kbd">Del</span> Remove node</div>
              <div><span class="kbd">Space</span> Run</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Canvas -->
      <div id="canvas-wrap" class="canvas-wrap" style="flex:1;position:relative"
        ondragover="event.preventDefault()"
        ondrop="onCanvasDrop(event)"
        onmousedown="onCanvasMouseDown(event)"
        onmousemove="onCanvasMouseMove(event)"
        onmouseup="onCanvasMouseUp(event)">
        <svg id="edges-svg" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1"></svg>
        <div id="nodes-container" style="position:absolute;inset:0;z-index:2">
          \${nodes.map(n => renderBuilderNode(n)).join('')}
        </div>
        \${nodes.length === 0 ? \`
          <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none">
            <div style="font-size:40px;margin-bottom:12px;opacity:0.3">⚡</div>
            <div style="font-size:14px;color:var(--text-3);opacity:0.7">Drag nodes from the palette or click to add</div>
          </div>
        \` : ''}
      </div>

      <!-- Properties Panel -->
      <div class="panel" style="width:\${selectedNode ? '280px' : '0px'};transition:width 0.2s;overflow:hidden;border-left:1px solid var(--border)">
        \${selectedNode ? renderNodePanel(selectedNode) : ''}
      </div>
    </div>
  \`
}

function renderBuilderNode(node) {
  const c = nodeColors[node.type] || nodeColors.action
  const d = node.data || {}
  const bs = state.builderState
  const isSelected = bs.selectedNodeId === node.id
  const px = (node.position.x + bs.pan.x) * bs.zoom
  const py = (node.position.y + bs.pan.y) * bs.zoom
  return \`
    <div id="node-\${node.id}" class="canvas-node node-\${node.type} \${isSelected ? 'selected' : ''}"
      style="left:\${px}px;top:\${py}px;transform:scale(\${bs.zoom});transform-origin:top left"
      onmousedown="onNodeMouseDown(event,'\${node.id}')"
      onclick="selectNode(event,'\${node.id}')">
      <div class="node-header" style="background:\${c.header};color:\${c.text};border-bottom:1px solid \${c.border}20">
        <i class="fas \${nodeTypeIcons[node.type]}" style="font-size:10px"></i>
        <span style="font-size:12px">\${d.label || node.type}</span>
        <button style="margin-left:auto;background:none;border:none;cursor:pointer;color:\${c.text};opacity:0.6;padding:0;font-size:10px" onmousedown="event.stopPropagation()" onclick="event.stopPropagation();removeNode('\${node.id}')"><i class="fas fa-times"></i></button>
      </div>
      <div class="node-body">
        <div style="font-size:10px;color:var(--text-3)">\${d.service ? \`\${d.service} · \${d.action || ''}\` : d.subType || node.type}</div>
      </div>
      <div class="node-handle handle-left" onmousedown="startConnection(event,'\${node.id}','input')"></div>
      <div class="node-handle handle-right" onmousedown="startConnection(event,'\${node.id}','output')"></div>
    </div>
  \`
}

function renderNodePanel(node) {
  const d = node.data || {}
  return \`
    <div style="padding:16px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
        <span style="font-size:13px;font-weight:600;text-transform:capitalize">\${node.type} Node</span>
        <button class="btn btn-ghost btn-icon btn-xs" onclick="selectNode(null,null)"><i class="fas fa-times"></i></button>
      </div>
      <div style="margin-bottom:12px">
        <div class="input-label">Label</div>
        <input class="input" value="\${d.label || ''}" onchange="updateNodeData('\${node.id}','label',this.value)"/>
      </div>
      \${node.type === 'trigger' ? \`
        <div style="margin-bottom:12px">
          <div class="input-label">Trigger Type</div>
          <select class="input" onchange="updateNodeData('\${node.id}','subType',this.value)">
            \${['cron','webhook','manual','extension_browser','extension_vscode'].map(t => \`<option \${d.subType===t?'selected':''}>\${t}</option>\`).join('')}
          </select>
        </div>
        \${d.subType === 'cron' ? \`<div><div class="input-label">Cron Expression</div><input class="input monospace" value="\${d.cron||'0 9 * * 1-5'}" placeholder="0 9 * * 1-5" onchange="updateNodeData('\${node.id}','cron',this.value)"/><div style="font-size:10px;color:var(--text-3);margin-top:3px">\${d.cron||'Every weekday at 9am'}</div></div>\` : ''}
        \${d.subType === 'webhook' ? \`<div><div class="input-label">Webhook URL</div><div style="background:var(--bg-3);border:1px solid var(--border);border-radius:6px;padding:8px;font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--primary-3);word-break:break-all">https://flowgraph.io/wh/\${state.user?.id||'user'}/wf-\${Date.now().toString(36)}</div></div>\` : ''}
      \` : ''}
      \${node.type === 'action' ? \`
        <div style="margin-bottom:12px">
          <div class="input-label">Service</div>
          <select class="input" onchange="updateNodeData('\${node.id}','service',this.value)">
            \${['notion','slack','github','google','stripe','airtable','linear','http','sendgrid'].map(s => \`<option \${d.service===s?'selected':''}>\${s}</option>\`).join('')}
          </select>
        </div>
        <div>
          <div class="input-label">Action</div>
          <input class="input" value="\${d.action||''}" placeholder="query_database, post_message..." onchange="updateNodeData('\${node.id}','action',this.value)"/>
        </div>
      \` : ''}
      \${node.type === 'condition' ? \`
        <div style="margin-bottom:12px">
          <div class="input-label">Field</div>
          <input class="input" value="\${d.field||''}" placeholder="status, action..." onchange="updateNodeData('\${node.id}','field',this.value)"/>
        </div>
        <div style="margin-bottom:12px">
          <div class="input-label">Operator</div>
          <select class="input" onchange="updateNodeData('\${node.id}','operator',this.value)">
            \${['equals','not_equals','contains','gt','lt','exists'].map(o => \`<option \${d.operator===o?'selected':''}>\${o}</option>\`).join('')}
          </select>
        </div>
        <div>
          <div class="input-label">Value</div>
          <input class="input" value="\${d.value||''}" onchange="updateNodeData('\${node.id}','value',this.value)"/>
        </div>
      \` : ''}
      \${node.type === 'transform' ? \`
        <div style="margin-bottom:12px">
          <div class="input-label">Transform Type</div>
          <select class="input" onchange="updateNodeData('\${node.id}','transformType',this.value)">
            \${['template','map','filter','json_parse','aggregate','extract'].map(t => \`<option \${d.transformType===t?'selected':''}>\${t}</option>\`).join('')}
          </select>
        </div>
        \${d.transformType === 'template' ? \`<div><div class="input-label">Template</div><textarea class="input" rows="3" placeholder="{{title}} - {{status}}" onchange="updateNodeData('\${node.id}','template',this.value)">\${d.template||''}</textarea></div>\` : ''}
      \` : ''}
      \${node.type === 'delay' ? \`
        <div>
          <div class="input-label">Delay (ms)</div>
          <input class="input" type="number" value="\${d.ms||1000}" onchange="updateNodeData('\${node.id}','ms',parseInt(this.value))"/>
        </div>
      \` : ''}
      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
        <button class="btn btn-danger btn-sm" style="width:100%;justify-content:center" onclick="removeNode('\${node.id}')"><i class="fas fa-trash"></i> Remove Node</button>
      </div>
    </div>
  \`
}

// ---- Canvas Interaction ----
function initCanvas() {
  const wfId = state.data.workflowId
  if (wfId && wfId !== state.builderState.currentWorkflowId) {
    state.builderState.currentWorkflowId = wfId
    api.get('/workflows/' + wfId).then(({ data }) => {
      _canvasWf = data
      state.builderState.nodes = data.graph.nodes || []
      state.builderState.edges = data.graph.edges || []
      refreshCanvas()
    }).catch(() => toast('Could not load workflow', 'error'))
  } else if (!wfId) {
    state.builderState.nodes = []
    state.builderState.edges = []
    state.builderState.currentWorkflowId = null
    _canvasWf = null
    refreshCanvas()
  }
  drawEdges()
}

function refreshCanvas() {
  const container = document.getElementById('nodes-container')
  if (!container) return
  const bs = state.builderState
  container.innerHTML = bs.nodes.map(n => renderBuilderNode(n)).join('')
  if (bs.nodes.length === 0) {
    const wrap = document.getElementById('canvas-wrap')
    const ghost = wrap?.querySelector('.empty-ghost')
    if (!ghost) {
      const div = document.createElement('div')
      div.className = 'empty-ghost'
      div.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none'
      div.innerHTML = '<div style="font-size:40px;margin-bottom:12px;opacity:0.3">⚡</div><div style="font-size:14px;color:var(--text-3);opacity:0.7">Drag nodes from the palette or click to add</div>'
      wrap?.appendChild(div)
    }
  }
  drawEdges()
}

function drawEdges() {
  const svg = document.getElementById('edges-svg')
  if (!svg) return
  const bs = state.builderState
  svg.innerHTML = bs.edges.map(e => {
    const srcEl = document.getElementById('node-' + e.source)
    const tgtEl = document.getElementById('node-' + e.target)
    if (!srcEl || !tgtEl) return ''
    const sw = srcEl.offsetWidth, sh = srcEl.offsetHeight
    const tw = tgtEl.offsetWidth, th = tgtEl.offsetHeight
    const x1 = parseFloat(srcEl.style.left) + sw, y1 = parseFloat(srcEl.style.top) + sh / 2
    const x2 = parseFloat(tgtEl.style.left), y2 = parseFloat(tgtEl.style.top) + th / 2
    const cx = (x1 + x2) / 2
    const path = \`M\${x1},\${y1} C\${cx},\${y1} \${cx},\${y2} \${x2},\${y2}\`
    return \`<path d="\${path}" fill="none" stroke="var(--primary)" stroke-width="1.5" opacity="0.7" stroke-dasharray="\${e.condition ? '5,3' : 'none'}"/>
      \${e.label ? \`<text x="\${(x1+x2)/2}" y="\${(y1+y2)/2-5}" text-anchor="middle" font-size="10" fill="var(--text-3)">\${e.label}</text>\` : ''}\`
  }).join('')
}

let _dragOffsetX = 0, _dragOffsetY = 0, _dragNodeId = null
let _isPanDragging = false, _panStart = { x: 0, y: 0 }

function onNodeMouseDown(event, nodeId) {
  event.stopPropagation()
  const bs = state.builderState
  const el = document.getElementById('node-' + nodeId)
  if (!el) return
  _dragNodeId = nodeId
  _dragOffsetX = event.clientX - parseFloat(el.style.left)
  _dragOffsetY = event.clientY - parseFloat(el.style.top)
  el.classList.add('dragging')
}

function onCanvasMouseDown(event) {
  if (event.target.id === 'canvas-wrap' || event.target.id === 'nodes-container') {
    _isPanDragging = true
    _panStart = { x: event.clientX - state.builderState.pan.x, y: event.clientY - state.builderState.pan.y }
    selectNode(null, null)
  }
}

function onCanvasMouseMove(event) {
  if (_dragNodeId) {
    const node = state.builderState.nodes.find(n => n.id === _dragNodeId)
    const el = document.getElementById('node-' + _dragNodeId)
    if (!node || !el) return
    const x = event.clientX - _dragOffsetX
    const y = event.clientY - _dragOffsetY
    el.style.left = x + 'px'
    el.style.top = y + 'px'
    node.position = { x: x - state.builderState.pan.x, y: y - state.builderState.pan.y }
    drawEdges()
  }
}

function onCanvasMouseUp(event) {
  if (_dragNodeId) {
    const el = document.getElementById('node-' + _dragNodeId)
    el?.classList.remove('dragging')
    _dragNodeId = null
  }
  _isPanDragging = false
}

function onPaletteDragStart(event, type) {
  event.dataTransfer.setData('nodeType', type)
}

function onCanvasDrop(event) {
  event.preventDefault()
  const type = event.dataTransfer.getData('nodeType')
  if (!type) return
  const wrap = document.getElementById('canvas-wrap')
  const rect = wrap.getBoundingClientRect()
  const x = event.clientX - rect.left - state.builderState.pan.x
  const y = event.clientY - rect.top - state.builderState.pan.y
  addNodeToCanvas(type, x, y)
}

function addNodeToCanvas(type, x, y) {
  const bs = state.builderState
  const wrap = document.getElementById('canvas-wrap')
  const cx = wrap ? wrap.offsetWidth / 2 : 400
  const cy = wrap ? wrap.offsetHeight / 2 : 300
  const node = {
    id: 'n' + Date.now(),
    type,
    position: { x: x !== undefined ? x : cx + Math.random() * 60 - 30, y: y !== undefined ? y : cy + Math.random() * 60 - 30 },
    data: { label: type.charAt(0).toUpperCase() + type.slice(1), ...(type === 'action' ? { service: 'http', action: 'post' } : {}) }
  }
  bs.nodes.push(node)
  refreshCanvas()
  selectNode(null, node.id)
}

function selectNode(event, nodeId) {
  if (event) event.stopPropagation()
  state.builderState.selectedNodeId = nodeId
  // Re-render panel only
  const panel = document.querySelector('.panel')
  if (panel) {
    const selectedNode = state.builderState.nodes.find(n => n.id === nodeId)
    panel.style.width = selectedNode ? '280px' : '0px'
    panel.innerHTML = selectedNode ? renderNodePanel(selectedNode) : ''
  }
  // Update node selection highlight
  document.querySelectorAll('.canvas-node').forEach(el => el.classList.remove('selected'))
  if (nodeId) document.getElementById('node-' + nodeId)?.classList.add('selected')
}

function removeNode(nodeId) {
  const bs = state.builderState
  bs.nodes = bs.nodes.filter(n => n.id !== nodeId)
  bs.edges = bs.edges.filter(e => e.source !== nodeId && e.target !== nodeId)
  if (bs.selectedNodeId === nodeId) bs.selectedNodeId = null
  refreshCanvas()
  selectNode(null, null)
}

function updateNodeData(nodeId, key, value) {
  const node = state.builderState.nodes.find(n => n.id === nodeId)
  if (node) { node.data = { ...node.data, [key]: value } }
}

function clearCanvas() {
  state.builderState.nodes = []
  state.builderState.edges = []
  state.builderState.selectedNodeId = null
  refreshCanvas()
}

function startConnection(event, nodeId, direction) {
  event.stopPropagation()
  event.preventDefault()
  // Simple connection: just connect to next clicked node
  const bs = state.builderState
  if (!bs.connecting) {
    bs.connecting = { from: nodeId }
    toast('Click target node to connect', 'info', 2000)
  } else {
    if (bs.connecting.from !== nodeId) {
      bs.edges.push({ id: 'e' + Date.now(), source: bs.connecting.from, target: nodeId })
      drawEdges()
      toast('Nodes connected!', 'success', 1500)
    }
    bs.connecting = null
  }
}

async function saveBuilderWorkflow() {
  const bs = state.builderState
  const name = _canvasWf?.name || prompt('Workflow name:', 'My Workflow')
  if (!name) return

  const graph = { nodes: bs.nodes, edges: bs.edges }

  try {
    if (bs.currentWorkflowId) {
      await api.put('/workflows/' + bs.currentWorkflowId, { name, graph })
      toast('Workflow saved!', 'success')
    } else {
      const { data } = await api.post('/workflows', { name, triggerType: 'MANUAL', graph })
      bs.currentWorkflowId = data.id
      _canvasWf = data
      toast('Workflow created!', 'success')
    }
  } catch (err) { toast('Save failed: ' + err.message, 'error') }
}

// ================================================================
// VS CODE-LIKE IDE
// ================================================================
function renderIDELayout() {
  const ideState = state.ideState
  const files = ideState.files || []
  const activeFile = files.find(f => f.id === ideState.activeFileId)
  const langIcons = { javascript: '🟨', typescript: '🔷', python: '🐍', sql: '🗄️', bash: '🖥️', json: '📋', html: '🌐', css: '🎨', markdown: '📝', plaintext: '📄' }
  return \`
    <div style="display:flex;height:100vh;overflow:hidden;background:var(--bg);flex-direction:column">
      <!-- IDE Topbar -->
      <div style="height:40px;background:var(--bg-2);border-bottom:1px solid var(--border);display:flex;align-items:center;padding:0 12px;gap:8px;flex-shrink:0">
        <button class="btn btn-ghost btn-sm" onclick="navigate('dashboard')"><i class="fas fa-arrow-left" style="font-size:11px"></i></button>
        <div style="display:flex;align-items:center;gap:6px">
          <i class="fas fa-terminal" style="color:var(--primary);font-size:12px"></i>
          <span style="font-size:13px;font-weight:600">FlowGraph IDE</span>
        </div>
        <div style="margin-left:auto;display:flex;gap:6px;align-items:center">
          <select id="ide-lang-select" class="input" style="width:130px;padding:4px 8px;font-size:12px" onchange="changeLanguage(this.value)">
            \${['javascript','typescript','python','sql','bash','json','html','css','markdown'].map(l => \`<option value="\${l}" \${activeFile?.language===l?'selected':''}>\${langIcons[l]||'📄'} \${l}</option>\`).join('')}
          </select>
          <button class="btn btn-success btn-sm" onclick="runActiveFile()" id="run-btn"><i class="fas fa-play"></i> Run</button>
          <button class="btn btn-secondary btn-sm" onclick="saveActiveFile()"><i class="fas fa-save"></i> Save</button>
          <button class="btn btn-ghost btn-sm" onclick="showGitHubPushModal()"><i class="fab fa-github"></i> Push</button>
          <button class="btn btn-primary btn-sm" onclick="createNewFile()"><i class="fas fa-plus"></i> New File</button>
        </div>
      </div>
      <!-- IDE Body -->
      <div style="flex:1;display:flex;overflow:hidden">
        <!-- File Explorer -->
        <div class="ide-sidebar">
          <div style="padding:10px 14px;font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
            EXPLORER <button class="btn btn-ghost btn-icon btn-xs" onclick="createNewFile()"><i class="fas fa-plus" style="font-size:10px"></i></button>
          </div>
          <div id="file-list" style="flex:1;overflow-y:auto;padding:6px 0">
            \${files.map(f => \`
              <div class="file-item \${f.id === ideState.activeFileId ? 'active' : ''}" onclick="openFile('\${f.id}')">
                <span style="font-size:13px">\${langIcons[f.language]||'📄'}</span>
                <span style="flex:1;truncate">\${f.name}</span>
                <button class="btn btn-ghost btn-icon btn-xs" style="opacity:0" onmouseenter="this.style.opacity='1'" onmouseleave="this.style.opacity='0'" onclick="event.stopPropagation();deleteFile('\${f.id}','\${f.name}')"><i class="fas fa-trash" style="font-size:9px;color:var(--danger)"></i></button>
              </div>
            \`).join('')}
            \${files.length === 0 ? \`<div style="padding:20px 14px;font-size:12px;color:var(--text-3);text-align:center">No files yet.<br/><a onclick="createNewFile()" style="color:var(--primary-3);cursor:pointer">Create one</a></div>\` : ''}
          </div>
          <!-- GitHub Panel -->
          <div style="border-top:1px solid var(--border);padding:10px">
            <div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:8px">GitHub</div>
            <button class="btn btn-secondary btn-xs" style="width:100%;justify-content:center;margin-bottom:6px" onclick="showGitHubPushModal()"><i class="fab fa-github"></i> Push to GitHub</button>
            <button class="btn btn-ghost btn-xs" style="width:100%;justify-content:center" onclick="loadGitHubRepos()"><i class="fas fa-code-branch"></i> View Repos</button>
          </div>
        </div>

        <!-- Editor Area -->
        <div class="ide-editor">
          <!-- Editor Tabs -->
          <div style="display:flex;background:var(--bg-2);border-bottom:1px solid var(--border);overflow-x:auto;flex-shrink:0;height:36px">
            \${files.map(f => \`
              <div style="display:flex;align-items:center;gap:6px;padding:0 14px;height:36px;cursor:pointer;border-right:1px solid var(--border);font-size:12px;white-space:nowrap;transition:background 0.1s;\${f.id === ideState.activeFileId ? 'background:var(--bg);color:var(--text);border-bottom:2px solid var(--primary);' : 'color:var(--text-3)'}" onclick="openFile('\${f.id}')">
                \${langIcons[f.language]||'📄'} \${f.name}
                <span onclick="event.stopPropagation();closeFile('\${f.id}')" style="opacity:0.5;cursor:pointer;font-size:11px" onmouseenter="this.style.opacity='1'" onmouseleave="this.style.opacity='0.5'">✕</span>
              </div>
            \`).join('')}
          </div>
          <!-- Monaco Editor Container -->
          <div id="monaco-editor" style="flex:1;min-height:0"></div>
          <!-- Terminal -->
          <div class="ide-terminal" id="ide-terminal">
            <div style="padding:8px 12px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-3);display:flex;align-items:center;gap:8px">
              <i class="fas fa-terminal"></i> TERMINAL
              <button class="btn btn-ghost btn-xs" style="margin-left:auto" onclick="clearTerminal()"><i class="fas fa-trash-can" style="font-size:10px"></i></button>
            </div>
            <div id="terminal-output" style="padding:8px 12px">
              \${(ideState.terminal || []).map(line => \`<div class="log-line log-\${line.type}">\${line.text}</div>\`).join('')}
              \${ideState.terminal?.length === 0 ? \`<div style="color:var(--text-3);font-size:12px">$ FlowGraph IDE Terminal — ready</div>\` : ''}
            </div>
          </div>
        </div>
      </div>
    </div>
  \`
}

let monacoEditor = null

function initIDE() {
  // Load files
  api.get('/files').then(({ data }) => {
    state.ideState.files = data.files || []
    if (!state.ideState.activeFileId && data.files.length > 0) {
      state.ideState.activeFileId = data.files[0].id
    }
    updateFileList()
    updateEditorTabs()
    if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
  })

  // Initialize Monaco Editor
  require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs' } })
  require(['vs/editor/editor.main'], function(monaco) {
    window.monacoLib = monaco
    const container = document.getElementById('monaco-editor')
    if (!container) return
    monacoEditor = monaco.editor.create(container, {
      value: '// Welcome to FlowGraph IDE\\n// Select a file from the explorer or create a new one',
      language: 'javascript',
      theme: 'vs-dark',
      fontSize: 13,
      fontFamily: "'JetBrains Mono', monospace",
      minimap: { enabled: true },
      wordWrap: 'on',
      lineNumbers: 'on',
      automaticLayout: true,
      scrollBeyondLastLine: false,
      folding: true,
      bracketPairColorization: { enabled: true },
      smoothScrolling: true,
      cursorBlinking: 'smooth',
    })
    // Load active file
    if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
    // Auto-save
    monacoEditor.onDidChangeModelContent(() => {
      clearTimeout(window._autoSaveTimer)
      window._autoSaveTimer = setTimeout(saveActiveFile, 2000)
    })
    // Keyboard shortcuts
    monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveActiveFile)
    monacoEditor.addCommand(monaco.KeyCode.F5, runActiveFile)
  })
}

function updateFileList() {
  const list = document.getElementById('file-list')
  if (!list) return
  const files = state.ideState.files
  const ideState = state.ideState
  const langIcons = { javascript: '🟨', typescript: '🔷', python: '🐍', sql: '🗄️', bash: '🖥️', json: '📋', html: '🌐', css: '🎨', markdown: '📝', plaintext: '📄' }
  list.innerHTML = files.map(f => \`
    <div class="file-item \${f.id === ideState.activeFileId ? 'active' : ''}" onclick="openFile('\${f.id}')">
      <span>\${langIcons[f.language]||'📄'}</span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${f.name}</span>
    </div>
  \`).join('') || '<div style="padding:20px 14px;font-size:12px;color:var(--text-3);text-align:center">No files</div>'
}

function updateEditorTabs() {
  // Handled by re-render
}

function openFile(fileId) {
  const f = state.ideState.files.find(f => f.id === fileId)
  if (!f) return
  state.ideState.activeFileId = fileId
  updateFileList()
  if (monacoEditor && window.monacoLib) {
    const langMap = { javascript: 'javascript', typescript: 'typescript', python: 'python', sql: 'sql', bash: 'shell', json: 'json', html: 'html', css: 'css', markdown: 'markdown' }
    const model = window.monacoLib.editor.createModel(f.content, langMap[f.language] || 'plaintext')
    monacoEditor.setModel(model)
    monacoEditor.focus()
  }
}

function closeFile(fileId) {
  const files = state.ideState.files
  const idx = files.findIndex(f => f.id === fileId)
  if (idx === -1) return
  files.splice(idx, 1)
  if (state.ideState.activeFileId === fileId) {
    state.ideState.activeFileId = files[idx]?.id || files[idx - 1]?.id || null
    if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
    else if (monacoEditor) monacoEditor.setValue('// Select or create a file')
  }
  updateFileList()
}

async function saveActiveFile() {
  const fileId = state.ideState.activeFileId
  if (!fileId || !monacoEditor) return
  const content = monacoEditor.getValue()
  try {
    await api.put('/files/' + fileId, { content })
    const f = state.ideState.files.find(f => f.id === fileId)
    if (f) f.content = content
  } catch {}
}

async function runActiveFile() {
  const fileId = state.ideState.activeFileId
  const f = state.ideState.files.find(f => f.id === fileId)
  if (!f) return toast('No file selected', 'error')

  const btn = document.getElementById('run-btn')
  if (btn) { btn.innerHTML = '<i class="fas fa-spinner spin"></i> Running...'; btn.disabled = true }

  addTerminalLine(\`$ Running \${f.name} (\${f.language})...\`, 'info')

  const content = monacoEditor ? monacoEditor.getValue() : f.content
  try {
    const { data } = await api.post('/files/' + fileId + '/run', { code: content })
    if (data.output) data.output.split('\\n').forEach(line => addTerminalLine(line, 'success'))
    if (data.error) addTerminalLine('ERROR: ' + data.error, 'error')
    addTerminalLine(\`Exit code: \${data.exitCode} · Duration: \${data.duration}ms\`, 'info')
  } catch (err) {
    addTerminalLine('Run failed: ' + err.message, 'error')
  }
  if (btn) { btn.innerHTML = '<i class="fas fa-play"></i> Run'; btn.disabled = false }
}

function addTerminalLine(text, type = 'info') {
  state.ideState.terminal = state.ideState.terminal || []
  state.ideState.terminal.push({ text, type })
  const out = document.getElementById('terminal-output')
  if (out) {
    const div = document.createElement('div')
    div.className = \`log-line log-\${type}\`
    div.textContent = text
    out.appendChild(div)
    out.scrollTop = out.scrollHeight
  }
}

function clearTerminal() {
  state.ideState.terminal = []
  const out = document.getElementById('terminal-output')
  if (out) out.innerHTML = '<div style="color:var(--text-3);font-size:12px">$ FlowGraph IDE Terminal — cleared</div>'
}

async function createNewFile() {
  const name = prompt('File name (e.g. script.py, workflow.js):')
  if (!name) return
  const lang = detectLanguage(name)
  try {
    const { data } = await api.post('/files', { name, language: lang, content: getFileTemplate(lang, name) })
    state.ideState.files.push(data)
    state.ideState.activeFileId = data.id
    updateFileList()
    openFile(data.id)
    toast(\`Created \${name}\`, 'success')
  } catch (err) { toast('Failed to create file', 'error') }
}

async function deleteFile(id, name) {
  showConfirmModal(\`Delete "\${name}"?\`, 'This cannot be undone.', async () => {
    await api.delete('/files/' + id)
    state.ideState.files = state.ideState.files.filter(f => f.id !== id)
    if (state.ideState.activeFileId === id) {
      state.ideState.activeFileId = state.ideState.files[0]?.id || null
      if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
    }
    updateFileList()
    toast('File deleted', 'info')
  })
}

function changeLanguage(lang) {
  const fileId = state.ideState.activeFileId
  const f = state.ideState.files.find(f => f.id === fileId)
  if (!f) return
  f.language = lang
  api.put('/files/' + fileId, { language: lang }).catch(() => {})
  if (monacoEditor && window.monacoLib) {
    const langMap = { javascript: 'javascript', typescript: 'typescript', python: 'python', sql: 'sql', bash: 'shell', json: 'json', html: 'html', css: 'css', markdown: 'markdown' }
    window.monacoLib.editor.setModelLanguage(monacoEditor.getModel(), langMap[lang] || 'plaintext')
  }
}

function detectLanguage(filename) {
  const ext = filename.split('.').pop()?.toLowerCase()
  const map = { js: 'javascript', ts: 'typescript', py: 'python', sql: 'sql', sh: 'bash', json: 'json', html: 'html', css: 'css', md: 'markdown' }
  return map[ext] || 'plaintext'
}

function getFileTemplate(lang, name) {
  const templates = {
    javascript: \`// \${name}\\nconsole.log('Hello from FlowGraph IDE!');\\n\`,
    typescript: \`// \${name}\\nconst message: string = 'Hello from FlowGraph IDE!';\\nconsole.log(message);\\n\`,
    python: \`# \${name}\\nprint('Hello from FlowGraph IDE!')\\n\`,
    sql: \`-- \${name}\\nSELECT 'Hello from FlowGraph IDE!';\n\`,
    bash: \`#!/bin/bash\\n# \${name}\\necho "Hello from FlowGraph IDE!"\\n\`,
    json: \`{\\n  "name": "\${name}",\\n  "description": "FlowGraph workflow data"\\n}\\n\`,
    html: \`<!DOCTYPE html>\\n<html>\\n<head><title>\${name}</title></head>\\n<body>\\n  <h1>Hello from FlowGraph!</h1>\\n</body>\\n</html>\\n\`,
  }
  return templates[lang] || \`# \${name}\\n\`
}

// GitHub Push Modal
async function showGitHubPushModal() {
  let repos = []
  try {
    const { data } = await api.get('/github/repos')
    repos = data.repos || []
  } catch {}

  const files = state.ideState.files
  showModal(\`
    <div style="font-size:16px;font-weight:700;margin-bottom:16px;display:flex;align-items:center;gap:10px">
      <i class="fab fa-github"></i> Push to GitHub
    </div>
    <div style="margin-bottom:12px">
      <div class="input-label">Repository</div>
      <select class="input" id="gh-repo">
        \${repos.map(r => \`<option value="\${r.fullName}">\${r.fullName} (\${r.language || 'Unknown'})</option>\`).join('')}
        <option value="new">+ Create new repository</option>
      </select>
    </div>
    <div style="margin-bottom:12px">
      <div class="input-label">Branch</div>
      <input class="input" id="gh-branch" value="main" placeholder="main"/>
    </div>
    <div style="margin-bottom:16px">
      <div class="input-label">Commit message</div>
      <input class="input" id="gh-message" value="feat: update FlowGraph workflows" placeholder="Commit message..."/>
    </div>
    <div style="margin-bottom:16px">
      <div class="input-label">Files to push (\${files.length} total)</div>
      <div style="background:var(--bg-3);border:1px solid var(--border);border-radius:7px;padding:8px;max-height:120px;overflow-y:auto">
        \${files.map(f => \`<div style="display:flex;align-items:center;gap:8px;padding:3px 4px"><input type="checkbox" id="gh-file-\${f.id}" checked/><label for="gh-file-\${f.id}" style="font-size:12px;cursor:pointer">\${f.name}</label></div>\`).join('')}
      </div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="executePush()"><i class="fab fa-github"></i> Push</button>
    </div>
  \`)
}

async function executePush() {
  const repo = document.getElementById('gh-repo')?.value
  const branch = document.getElementById('gh-branch')?.value || 'main'
  const message = document.getElementById('gh-message')?.value || 'Update'
  if (!repo) return toast('Select a repository', 'error')

  const pushedFiles = state.ideState.files.filter(f => document.getElementById('gh-file-' + f.id)?.checked)
  closeModal()
  toast('Pushing to GitHub...', 'info')

  try {
    const { data } = await api.post('/github/push', { repo, branch, message, files: pushedFiles.map(f => f.name) })
    toast(\`Pushed \${data.commit.files} files · \${data.commit.sha.slice(0, 7)}\`, 'success', 5000)
  } catch (err) { toast('Push failed: ' + err.message, 'error') }
}

async function loadGitHubRepos() {
  try {
    const { data } = await api.get('/github/repos')
    showModal(\`
      <div style="font-size:16px;font-weight:700;margin-bottom:16px"><i class="fab fa-github"></i> Your Repositories</div>
      \${data.repos.map(r => \`
        <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border)">
          <i class="fas fa-\${r.private ? 'lock' : 'code-branch'}" style="color:var(--text-3)"></i>
          <div style="flex:1">
            <div style="font-size:13px;font-weight:600">\${r.name}</div>
            <div style="font-size:11px;color:var(--text-3)">\${r.fullName} · \${r.language || 'Unknown'} · ★ \${r.stars}</div>
          </div>
          <span class="badge badge-\${r.private ? 'gray' : 'success'}" style="font-size:10px">\${r.private ? 'Private' : 'Public'}</span>
        </div>
      \`).join('')}
      <div style="margin-top:14px;display:flex;justify-content:flex-end"><button class="btn btn-ghost" onclick="closeModal()">Close</button></div>
    \`)
  } catch { toast('Could not load repos. Connect GitHub in Integrations.', 'error') }
}

// ================================================================
// MODALS & UTILITIES
// ================================================================
function showModal(html) {
  const container = document.getElementById('modal-container')
  container.innerHTML = \`
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">\${html}</div>
    </div>
  \`
}

function closeModal() {
  document.getElementById('modal-container').innerHTML = ''
}

function showConfirmModal(title, body, onConfirm, confirmText = 'Confirm', cancelText = 'Cancel') {
  showModal(\`
    <div style="font-size:16px;font-weight:700;margin-bottom:10px">\${title}</div>
    <div style="font-size:13px;color:var(--text-2);margin-bottom:20px">\${body}</div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="closeModal()">\${cancelText}</button>
      <button class="btn btn-primary" onclick="closeModal();\${onConfirm.toString().includes('async') ? '' : '('}(\${onConfirm})()">\${confirmText}</button>
    </div>
  \`)
}

// Safer confirm modal
function showConfirmModal(title, body, onConfirm, confirmText = 'Confirm', cancelText = 'Cancel') {
  window._pendingConfirm = onConfirm
  showModal(\`
    <div style="font-size:16px;font-weight:700;margin-bottom:10px">\${title}</div>
    <div style="font-size:13px;color:var(--text-2);margin-bottom:20px">\${body}</div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="closeModal()">\${cancelText}</button>
      <button class="btn btn-primary" onclick="closeModal();window._pendingConfirm&&window._pendingConfirm()">\${confirmText}</button>
    </div>
  \`)
}

// Command Palette
function toggleCmdPalette() {
  if (document.getElementById('cmd-palette')) {
    document.getElementById('cmd-palette')?.remove()
    return
  }
  const cmds = [
    { icon: 'fa-chart-line', label: 'Go to Dashboard', action: "navigate('dashboard')" },
    { icon: 'fa-diagram-project', label: 'Go to Workflows', action: "navigate('workflows')" },
    { icon: 'fa-wand-magic-sparkles', label: 'Open Builder', action: "navigate('builder')" },
    { icon: 'fa-history', label: 'View Run History', action: "navigate('runs')" },
    { icon: 'fa-plug', label: 'Manage Integrations', action: "navigate('integrations')" },
    { icon: 'fa-layer-group', label: 'Browse Templates', action: "navigate('templates')" },
    { icon: 'fa-terminal', label: 'Open Code IDE', action: "navigate('ide')" },
    { icon: 'fa-cog', label: 'Settings', action: "navigate('settings')" },
    { icon: 'fa-plus', label: 'New Workflow', action: "navigate('builder')" },
    { icon: 'fa-sign-out-alt', label: 'Logout', action: 'logout()' },
  ]
  const el = document.createElement('div')
  el.id = 'cmd-palette'
  el.className = 'cmd-palette'
  el.innerHTML = \`
    <input class="cmd-input" placeholder="Type a command..." autofocus oninput="filterCmdPalette(this.value)" onkeydown="cmdPaletteKey(event)"/>
    <div id="cmd-list">
      \${cmds.map((c, i) => \`<div class="cmd-item \${i===0?'focused':''}" onclick="execCmd('\${c.action}');document.getElementById('cmd-palette')?.remove()"><i class="fas \${c.icon}" style="color:var(--text-3);width:16px"></i>\${c.label}</div>\`).join('')}
    </div>
  \`
  document.body.appendChild(el)
  el.querySelector('input').focus()
  document.addEventListener('keydown', closeCmdPaletteOnEsc)
}

function closeCmdPaletteOnEsc(e) {
  if (e.key === 'Escape') { document.getElementById('cmd-palette')?.remove(); document.removeEventListener('keydown', closeCmdPaletteOnEsc) }
}

function execCmd(action) { eval(action) }

function filterCmdPalette(query) {
  const items = document.querySelectorAll('.cmd-item')
  items.forEach(item => {
    item.style.display = item.textContent.toLowerCase().includes(query.toLowerCase()) ? '' : 'none'
  })
}

function cmdPaletteKey(event) {
  if (event.key === 'Escape') { document.getElementById('cmd-palette')?.remove(); return }
  const items = [...document.querySelectorAll('.cmd-item:not([style*="display: none"])')];
  const focused = document.querySelector('.cmd-item.focused')
  const idx = items.indexOf(focused)
  if (event.key === 'ArrowDown') { event.preventDefault(); items[idx + 1]?.classList.add('focused'); focused?.classList.remove('focused') }
  if (event.key === 'ArrowUp') { event.preventDefault(); items[idx - 1]?.classList.add('focused'); focused?.classList.remove('focused') }
  if (event.key === 'Enter' && focused) { focused.click() }
}

// ================================================================
// ATTACH HANDLERS
// ================================================================
function attachHandlers() {
  // Nothing to attach - all inline
}

// ================================================================
// KEYBOARD SHORTCUTS (global)
// ================================================================
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); toggleCmdPalette() }
  if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); navigate('builder') }
  if ((e.metaKey || e.ctrlKey) && e.key === 's' && state.view === 'builder') { e.preventDefault(); saveBuilderWorkflow() }
  if (e.key === 'Escape' && state.view === 'builder') { state.builderState.selectedNodeId = null; selectNode(null, null) }
})

// ================================================================
// AUTO-REFRESH
// ================================================================
setInterval(() => {
  if (state.token && state.user && (state.view === 'dashboard' || state.view === 'runs')) {
    // Refresh stats in background
    api.get('/stats').then(({ data }) => {
      // Update stat cards without full re-render
    }).catch(() => {})
  }
}, 30000)

// ================================================================
// INIT
// ================================================================
async function init() {
  if (state.token) {
    const ok = await loadUser()
    if (ok) {
      initSSE()
      render()
      return
    }
  }
  navigate('login')
  render()
}

init()
</script>
</body>
</html>`)
})

export default app
