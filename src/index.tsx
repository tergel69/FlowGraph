import { Hono } from 'hono'
import { serveStatic } from 'hono/cloudflare-workers'
import { cors } from 'hono/cors'

const app = new Hono()

app.use('/api/*', cors())

// Mock data store (in production: PostgreSQL + Prisma)
const workflows: any[] = [
  {
    id: 'wf_1',
    name: 'Notion → Slack Digest',
    workspaceId: 'ws_1',
    triggerType: 'SCHEDULE',
    isActive: true,
    version: 3,
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    updatedAt: new Date(Date.now() - 3600000).toISOString(),
    graph: {
      nodes: [
        { id: 'trigger_1', type: 'trigger', position: { x: 100, y: 200 }, data: { label: 'Schedule Trigger', triggerType: 'SCHEDULE', config: { cron: '0 9 * * 1-5' } } },
        { id: 'action_1', type: 'action', position: { x: 350, y: 200 }, data: { label: 'Fetch Notion Pages', service: 'notion', action: 'query_database', config: { database_id: 'abc123' } } },
        { id: 'transform_1', type: 'transform', position: { x: 600, y: 200 }, data: { label: 'Format Message', transformType: 'map', config: { template: '{{title}} - {{status}}' } } },
        { id: 'action_2', type: 'action', position: { x: 850, y: 200 }, data: { label: 'Post to Slack', service: 'slack', action: 'post_message', config: { channel: '#updates' } } },
      ],
      edges: [
        { id: 'e1', source: 'trigger_1', target: 'action_1' },
        { id: 'e2', source: 'action_1', target: 'transform_1' },
        { id: 'e3', source: 'transform_1', target: 'action_2' },
      ]
    }
  },
  {
    id: 'wf_2',
    name: 'GitHub PR → Linear Issue',
    workspaceId: 'ws_1',
    triggerType: 'WEBHOOK',
    isActive: true,
    version: 1,
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    updatedAt: new Date(Date.now() - 7200000).toISOString(),
    graph: {
      nodes: [
        { id: 'trigger_1', type: 'trigger', position: { x: 100, y: 200 }, data: { label: 'GitHub Webhook', triggerType: 'WEBHOOK', config: { event: 'pull_request' } } },
        { id: 'condition_1', type: 'condition', position: { x: 350, y: 200 }, data: { label: 'Check PR State', conditionType: 'equals', config: { field: 'state', value: 'opened' } } },
        { id: 'action_1', type: 'action', position: { x: 600, y: 150 }, data: { label: 'Create Linear Issue', service: 'linear', action: 'create_issue', config: {} } },
        { id: 'action_2', type: 'action', position: { x: 600, y: 300 }, data: { label: 'Add PR Label', service: 'github', action: 'add_label', config: {} } },
      ],
      edges: [
        { id: 'e1', source: 'trigger_1', target: 'condition_1' },
        { id: 'e2', source: 'condition_1', target: 'action_1', label: 'true' },
        { id: 'e3', source: 'condition_1', target: 'action_2', label: 'false' },
      ]
    }
  },
  {
    id: 'wf_3',
    name: 'Browser Extension Capture',
    workspaceId: 'ws_1',
    triggerType: 'EXTENSION_BROWSER',
    isActive: false,
    version: 2,
    createdAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    graph: { nodes: [], edges: [] }
  }
]

const runs: any[] = [
  {
    id: 'run_1',
    workflowId: 'wf_1',
    workflowName: 'Notion → Slack Digest',
    userId: 'user_1',
    status: 'COMPLETED',
    startedAt: new Date(Date.now() - 3600000).toISOString(),
    completedAt: new Date(Date.now() - 3540000).toISOString(),
    input: { triggered_by: 'schedule', timestamp: new Date(Date.now() - 3600000).toISOString() },
    output: { messages_sent: 3, notion_pages: 5 },
    steps: [
      { id: 'step_1', nodeId: 'trigger_1', status: 'COMPLETED', startedAt: new Date(Date.now() - 3600000).toISOString(), completedAt: new Date(Date.now() - 3599000).toISOString(), input: {}, output: { trigger: 'schedule' } },
      { id: 'step_2', nodeId: 'action_1', status: 'COMPLETED', startedAt: new Date(Date.now() - 3599000).toISOString(), completedAt: new Date(Date.now() - 3580000).toISOString(), input: {}, output: { pages: [{ title: 'Q4 Planning', status: 'In Progress' }, { title: 'Product Roadmap', status: 'Done' }] } },
      { id: 'step_3', nodeId: 'transform_1', status: 'COMPLETED', startedAt: new Date(Date.now() - 3580000).toISOString(), completedAt: new Date(Date.now() - 3579000).toISOString(), input: {}, output: { message: 'Q4 Planning - In Progress\nProduct Roadmap - Done' } },
      { id: 'step_4', nodeId: 'action_2', status: 'COMPLETED', startedAt: new Date(Date.now() - 3579000).toISOString(), completedAt: new Date(Date.now() - 3540000).toISOString(), input: {}, output: { ok: true, ts: '1234567890.123456' } },
    ]
  },
  {
    id: 'run_2',
    workflowId: 'wf_1',
    workflowName: 'Notion → Slack Digest',
    userId: 'user_1',
    status: 'FAILED',
    startedAt: new Date(Date.now() - 7200000).toISOString(),
    completedAt: new Date(Date.now() - 7180000).toISOString(),
    input: { triggered_by: 'schedule' },
    output: null,
    steps: [
      { id: 'step_1', nodeId: 'trigger_1', status: 'COMPLETED', startedAt: new Date(Date.now() - 7200000).toISOString(), completedAt: new Date(Date.now() - 7199000).toISOString(), input: {}, output: {} },
      { id: 'step_2', nodeId: 'action_1', status: 'FAILED', startedAt: new Date(Date.now() - 7199000).toISOString(), completedAt: new Date(Date.now() - 7180000).toISOString(), input: {}, output: null, error: 'Notion API rate limit exceeded. Retry after 60s.' },
    ]
  },
  {
    id: 'run_3',
    workflowId: 'wf_2',
    workflowName: 'GitHub PR → Linear Issue',
    userId: 'user_1',
    status: 'RUNNING',
    startedAt: new Date(Date.now() - 60000).toISOString(),
    completedAt: null,
    input: { event: 'pull_request', action: 'opened', pr: { number: 42, title: 'feat: add dark mode' } },
    output: null,
    steps: [
      { id: 'step_1', nodeId: 'trigger_1', status: 'COMPLETED', startedAt: new Date(Date.now() - 60000).toISOString(), completedAt: new Date(Date.now() - 59000).toISOString(), input: {}, output: { event: 'pull_request' } },
      { id: 'step_2', nodeId: 'condition_1', status: 'RUNNING', startedAt: new Date(Date.now() - 59000).toISOString(), completedAt: null, input: {}, output: null },
    ]
  }
]

const credentials: any[] = [
  { id: 'cred_1', service: 'notion', status: 'connected', scopes: ['read_content', 'update_content'], expiresAt: new Date(Date.now() + 86400000 * 30).toISOString(), lastUsed: new Date(Date.now() - 3600000).toISOString() },
  { id: 'cred_2', service: 'google', status: 'connected', scopes: ['drive.readonly', 'gmail.send'], expiresAt: new Date(Date.now() + 86400000 * 7).toISOString(), lastUsed: new Date(Date.now() - 86400000).toISOString() },
  { id: 'cred_3', service: 'github', status: 'connected', scopes: ['repo', 'write:issues'], expiresAt: null, lastUsed: new Date(Date.now() - 7200000).toISOString() },
  { id: 'cred_4', service: 'slack', status: 'expired', scopes: ['chat:write', 'channels:read'], expiresAt: new Date(Date.now() - 86400000).toISOString(), lastUsed: new Date(Date.now() - 172800000).toISOString() },
]

// API Routes
app.get('/api/me', (c) => c.json({
  id: 'user_1',
  name: 'Alex Johnson',
  email: 'alex@flowgraph.io',
  avatar: 'AJ',
  plan: 'Pro',
  workspace: { id: 'ws_1', name: "Alex's Workspace" },
  stats: { workflows: workflows.length, totalRuns: 248, activeIntegrations: 3 }
}))

app.get('/api/workflows', (c) => c.json({ workflows, total: workflows.length }))

app.get('/api/workflows/:id', (c) => {
  const wf = workflows.find(w => w.id === c.req.param('id'))
  if (!wf) return c.json({ error: 'Not found' }, 404)
  return c.json(wf)
})

app.post('/api/workflows', async (c) => {
  const body = await c.req.json()
  const wf = {
    id: `wf_${Date.now()}`,
    workspaceId: 'ws_1',
    version: 1,
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...body
  }
  workflows.push(wf)
  return c.json(wf, 201)
})

app.put('/api/workflows/:id', async (c) => {
  const idx = workflows.findIndex(w => w.id === c.req.param('id'))
  if (idx === -1) return c.json({ error: 'Not found' }, 404)
  const body = await c.req.json()
  workflows[idx] = { ...workflows[idx], ...body, updatedAt: new Date().toISOString() }
  return c.json(workflows[idx])
})

app.delete('/api/workflows/:id', (c) => {
  const idx = workflows.findIndex(w => w.id === c.req.param('id'))
  if (idx === -1) return c.json({ error: 'Not found' }, 404)
  workflows.splice(idx, 1)
  return c.json({ success: true })
})

app.get('/api/runs', (c) => {
  const wfId = c.req.query('workflowId')
  const filtered = wfId ? runs.filter(r => r.workflowId === wfId) : runs
  return c.json({ runs: filtered, total: filtered.length })
})

app.get('/api/runs/:id', (c) => {
  const run = runs.find(r => r.id === c.req.param('id'))
  if (!run) return c.json({ error: 'Not found' }, 404)
  return c.json(run)
})

app.post('/api/runs/:id/retry', (c) => {
  const run = runs.find(r => r.id === c.req.param('id'))
  if (!run) return c.json({ error: 'Not found' }, 404)
  const newRun = {
    ...run,
    id: `run_${Date.now()}`,
    status: 'PENDING',
    startedAt: new Date().toISOString(),
    completedAt: null,
    steps: run.steps.map((s: any) => ({ ...s, status: 'PENDING', output: null, error: null }))
  }
  runs.push(newRun)
  return c.json(newRun, 201)
})

app.get('/api/credentials', (c) => c.json({ credentials }))

app.post('/api/credentials/connect', async (c) => {
  const body = await c.req.json()
  return c.json({ url: `https://auth.flowgraph.io/oauth/${body.service}?state=mock_state_123`, state: 'mock_state_123' })
})

app.delete('/api/credentials/:id', (c) => {
  const idx = credentials.findIndex(cr => cr.id === c.req.param('id'))
  if (idx === -1) return c.json({ error: 'Not found' }, 404)
  credentials.splice(idx, 1)
  return c.json({ success: true })
})

app.get('/api/stats', (c) => c.json({
  totalRuns: 248,
  successRate: 94.2,
  avgDuration: 2340,
  activeWorkflows: workflows.filter(w => w.isActive).length,
  runsLast7Days: [12, 18, 9, 24, 31, 16, 22],
  topWorkflows: [
    { name: 'Notion → Slack Digest', runs: 89, successRate: 97.8 },
    { name: 'GitHub PR → Linear Issue', runs: 156, successRate: 91.7 },
    { name: 'Browser Extension Capture', runs: 3, successRate: 100 },
  ]
}))

app.get('/api/templates', (c) => c.json({
  templates: [
    { id: 't1', name: 'Notion Weekly Digest', description: 'Summarize Notion pages and send to Slack every Monday morning', category: 'Productivity', uses: 1247, rating: 4.8, author: 'FlowGraph Team', tags: ['notion', 'slack', 'schedule'], triggerType: 'SCHEDULE' },
    { id: 't2', name: 'GitHub PR Notifier', description: 'Auto-create Linear issues and notify team when PRs are opened', category: 'Engineering', uses: 892, rating: 4.6, author: 'Community', tags: ['github', 'linear', 'webhook'], triggerType: 'WEBHOOK' },
    { id: 't3', name: 'Google Form → Airtable', description: 'Sync Google Form responses to Airtable automatically', category: 'Data', uses: 634, rating: 4.5, author: 'FlowGraph Team', tags: ['google', 'airtable', 'webhook'], triggerType: 'WEBHOOK' },
    { id: 't4', name: 'Browser Context Saver', description: 'Save current page context to Notion via browser extension', category: 'Research', uses: 421, rating: 4.7, author: 'Community', tags: ['browser', 'notion', 'extension'], triggerType: 'EXTENSION_BROWSER' },
    { id: 't5', name: 'Dead Letter Queue Alert', description: 'Monitor failed runs and alert via email with full diagnostic data', category: 'DevOps', uses: 318, rating: 4.4, author: 'FlowGraph Team', tags: ['monitoring', 'email', 'schedule'], triggerType: 'SCHEDULE' },
    { id: 't6', name: 'VS Code Git Commit Logger', description: 'Log git commits from VS Code to a shared team Notion database', category: 'Engineering', uses: 276, rating: 4.3, author: 'Community', tags: ['vscode', 'git', 'notion'], triggerType: 'EXTENSION_VSCODE' },
    { id: 't7', name: 'Stripe Payment to CRM', description: 'Create CRM entries and send welcome email on Stripe payment events', category: 'Sales', uses: 547, rating: 4.9, author: 'FlowGraph Team', tags: ['stripe', 'crm', 'email'], triggerType: 'WEBHOOK' },
    { id: 't8', name: 'Daily Report Generator', description: 'Aggregate metrics from multiple sources and generate daily PDF reports', category: 'Analytics', uses: 389, rating: 4.6, author: 'Community', tags: ['analytics', 'pdf', 'schedule'], triggerType: 'SCHEDULE' },
  ]
}))

// Serve static assets
app.use('/static/*', serveStatic({ root: './public' }))
app.use('/assets/*', serveStatic({ root: './public' }))

// Main SPA
app.get('*', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FlowGraph — Visual Automation Platform</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%236366f1'/><circle cx='8' cy='16' r='4' fill='white'/><circle cx='24' cy='8' r='4' fill='white'/><circle cx='24' cy='24' r='4' fill='white'/><line x1='12' y1='16' x2='20' y2='10' stroke='white' stroke-width='2'/><line x1='12' y1='16' x2='20' y2='22' stroke='white' stroke-width='2'/></svg>" />
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.0/css/all.min.css" />
  
  <script src="https://cdn.jsdelivr.net/npm/axios@1.6.8/dist/axios.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/dayjs.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/dayjs@1.11.10/plugin/relativeTime.js"></script>
  <script>dayjs.extend(window.dayjs_plugin_relativeTime);</script>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Inter', system-ui, -apple-system, sans-serif; background: #0f0f13; color: #e2e8f0; margin: 0; }
    :root {
      --primary: #6366f1; --primary-dark: #4f46e5; --primary-light: #818cf8;
      --surface: #1a1a24; --surface-2: #22222f; --surface-3: #2a2a3a;
      --border: #2e2e42; --border-light: #3a3a52;
      --text: #e2e8f0; --text-muted: #94a3b8; --text-dim: #64748b;
      --success: #22c55e; --warning: #f59e0b; --danger: #ef4444; --info: #3b82f6;
    }
    .sidebar { width: 240px; min-height: 100vh; background: var(--surface); border-right: 1px solid var(--border); position: fixed; top: 0; left: 0; z-index: 100; display: flex; flex-direction: column; }
    .main-content { margin-left: 240px; min-height: 100vh; }
    .topbar { height: 56px; background: var(--surface); border-bottom: 1px solid var(--border); display: flex; align-items: center; padding: 0 24px; position: sticky; top: 0; z-index: 50; }
    .card { background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; }
    .badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 100px; font-size: 11px; font-weight: 600; }
    .badge-success { background: rgba(34,197,94,.15); color: #22c55e; }
    .badge-danger { background: rgba(239,68,68,.15); color: #ef4444; }
    .badge-warning { background: rgba(245,158,11,.15); color: #f59e0b; }
    .badge-info { background: rgba(59,130,246,.15); color: #3b82f6; }
    .badge-purple { background: rgba(99,102,241,.15); color: #818cf8; }
    .badge-gray { background: rgba(100,116,139,.15); color: #94a3b8; }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border-radius: 8px; font-size: 14px; font-weight: 500; cursor: pointer; border: none; transition: all .15s; }
    .btn-primary { background: var(--primary); color: white; }
    .btn-primary:hover { background: var(--primary-dark); }
    .btn-ghost { background: transparent; color: var(--text-muted); }
    .btn-ghost:hover { background: var(--surface-3); color: var(--text); }
    .btn-danger { background: rgba(239,68,68,.1); color: #ef4444; }
    .btn-danger:hover { background: rgba(239,68,68,.2); }
    .btn-outline { background: transparent; color: var(--text); border: 1px solid var(--border-light); }
    .btn-outline:hover { border-color: var(--primary); color: var(--primary); }
    .btn-sm { padding: 5px 10px; font-size: 12px; }
    .nav-item { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-radius: 8px; cursor: pointer; font-size: 14px; color: var(--text-muted); margin: 2px 8px; transition: all .15s; }
    .nav-item:hover { background: var(--surface-3); color: var(--text); }
    .nav-item.active { background: rgba(99,102,241,.15); color: var(--primary-light); }
    .stat-card { background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
    .flow-canvas { width: 100%; height: calc(100vh - 56px); background: #0d0d15; position: relative; }
    /* React Flow custom styles */
    .react-flow__background { background: #0d0d15; }
    .react-flow__edge-path { stroke: #4f46e5; stroke-width: 2; }
    .react-flow__edge.selected .react-flow__edge-path { stroke: #818cf8; }
    .react-flow__handle { width: 10px; height: 10px; background: #4f46e5; border: 2px solid #0d0d15; }
    .react-flow__handle:hover { background: #818cf8; }
    .custom-node { padding: 0; border-radius: 10px; min-width: 180px; font-size: 13px; }
    .custom-node-header { padding: 10px 14px; border-radius: 10px 10px 0 0; display: flex; align-items: center; gap: 8px; font-weight: 600; }
    .custom-node-body { padding: 10px 14px; border-radius: 0 0 10px 10px; background: #1a1a28; border: 1px solid #2e2e42; border-top: none; }
    .trigger-node .custom-node-header { background: linear-gradient(135deg, #1a1032, #2d1b69); border: 1px solid #4c1d95; color: #c4b5fd; }
    .action-node .custom-node-header { background: linear-gradient(135deg, #0c2340, #1e3a6e); border: 1px solid #1e40af; color: #93c5fd; }
    .condition-node .custom-node-header { background: linear-gradient(135deg, #1a2400, #2d4100); border: 1px solid #3d6b00; color: #a3e635; }
    .transform-node .custom-node-header { background: linear-gradient(135deg, #1a1000, #3b2800); border: 1px solid #78350f; color: #fbbf24; }
    .node-toolbar { position: absolute; top: -36px; left: 50%; transform: translateX(-50%); display: flex; gap: 4px; background: #1a1a28; border: 1px solid #3a3a52; border-radius: 8px; padding: 4px; }
    .step-timeline { position: relative; }
    .step-timeline::before { content: ''; position: absolute; left: 19px; top: 24px; bottom: 0; width: 2px; background: var(--border); }
    .step-item { display: flex; gap: 16px; padding: 12px 0; position: relative; z-index: 1; }
    .step-dot { width: 20px; height: 20px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 10px; }
    .panel { background: var(--surface-2); border-left: 1px solid var(--border); width: 320px; height: 100%; overflow-y: auto; }
    .input-field { background: var(--surface-3); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; color: var(--text); font-size: 14px; width: 100%; outline: none; }
    .input-field:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(99,102,241,.1); }
    select.input-field option { background: #1a1a24; }
    .tabs { display: flex; border-bottom: 1px solid var(--border); }
    .tab { padding: 10px 20px; cursor: pointer; font-size: 14px; color: var(--text-muted); border-bottom: 2px solid transparent; margin-bottom: -1px; transition: all .15s; }
    .tab.active { color: var(--primary-light); border-bottom-color: var(--primary); }
    .scrollable { overflow-y: auto; }
    .scrollable::-webkit-scrollbar { width: 4px; }
    .scrollable::-webkit-scrollbar-track { background: transparent; }
    .scrollable::-webkit-scrollbar-thumb { background: var(--border); border-radius: 4px; }
    .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.7); display: flex; align-items: center; justify-content: center; z-index: 200; backdrop-filter: blur(4px); }
    .modal { background: var(--surface-2); border: 1px solid var(--border); border-radius: 16px; padding: 28px; min-width: 440px; max-width: 600px; width: 90%; }
    .table-row { display: grid; padding: 12px 16px; border-bottom: 1px solid var(--border); transition: background .1s; }
    .table-row:hover { background: var(--surface-3); }
    .node-palette-item { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px; cursor: grab; border: 1px solid var(--border); background: var(--surface-3); font-size: 13px; user-select: none; transition: all .15s; }
    .node-palette-item:hover { border-color: var(--primary); background: rgba(99,102,241,.05); }
    .run-log-line { padding: 4px 12px; font-family: 'Fira Code', monospace; font-size: 12px; border-left: 3px solid transparent; }
    .run-log-line:hover { background: var(--surface-3); }
    .run-log-line.info { border-color: var(--info); }
    .run-log-line.success { border-color: var(--success); }
    .run-log-line.error { border-color: var(--danger); }
    .run-log-line.warn { border-color: var(--warning); }
    .tooltip { position: relative; }
    .tooltip:hover::after { content: attr(data-tip); position: absolute; bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); background: #1a1a28; border: 1px solid var(--border); border-radius: 6px; padding: 4px 8px; font-size: 12px; white-space: nowrap; color: var(--text); z-index: 999; }
    .pulse { animation: pulse 2s infinite; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .slide-in { animation: slideIn .2s ease-out; }
    @keyframes slideIn { from { transform: translateX(20px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
    .fade-in { animation: fadeIn .2s ease-out; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    .gradient-text { background: linear-gradient(135deg, #818cf8, #34d399); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
    .glow { box-shadow: 0 0 20px rgba(99,102,241,.3); }
    .metric-change { font-size: 11px; padding: 2px 6px; border-radius: 4px; }
    .metric-up { background: rgba(34,197,94,.1); color: #22c55e; }
    .metric-down { background: rgba(239,68,68,.1); color: #ef4444; }
    .chart-bar { background: var(--primary); border-radius: 4px 4px 0 0; transition: height .5s ease; }
    .integration-card { border: 1px solid var(--border); border-radius: 12px; padding: 20px; background: var(--surface-2); transition: all .2s; }
    .integration-card:hover { border-color: var(--primary); }
    .kbd { background: var(--surface-3); border: 1px solid var(--border); border-radius: 4px; padding: 2px 6px; font-size: 11px; font-family: monospace; }
    .empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 20px; color: var(--text-muted); text-align: center; }
    .avatar { width: 32px; height: 32px; border-radius: 50%; background: var(--primary); color: white; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
    .progress-bar { height: 4px; background: var(--surface-3); border-radius: 4px; overflow: hidden; }
    .progress-fill { height: 100%; border-radius: 4px; background: var(--primary); transition: width .5s ease; }
    .react-flow__controls { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; }
    .react-flow__controls button { background: var(--surface-2); border-color: var(--border); color: var(--text); }
    .react-flow__controls button:hover { background: var(--surface-3); }
    .react-flow__minimap { background: var(--surface-2) !important; border: 1px solid var(--border) !important; border-radius: 8px !important; }
    .mini-chart { display: flex; align-items: flex-end; gap: 3px; height: 40px; }
    .mini-bar { background: rgba(99,102,241,.4); border-radius: 2px; min-width: 8px; transition: background .2s; }
    .mini-bar:hover { background: var(--primary); }
    #toast-container { position: fixed; bottom: 24px; right: 24px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; }
    .toast { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 12px 16px; display: flex; align-items: center; gap: 10px; font-size: 14px; min-width: 300px; max-width: 400px; box-shadow: 0 8px 24px rgba(0,0,0,.4); animation: slideToast .3s ease-out; }
    @keyframes slideToast { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
    .toast.success { border-color: var(--success); }
    .toast.error { border-color: var(--danger); }
    .toast.info { border-color: var(--info); }
    .search-highlight { background: rgba(99,102,241,.2); border-radius: 2px; }
    .workflow-card { border: 1px solid var(--border); border-radius: 12px; padding: 20px; background: var(--surface-2); transition: all .2s; cursor: pointer; }
    .workflow-card:hover { border-color: var(--primary); transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,.3); }
    .json-tree { font-family: 'Fira Code', monospace; font-size: 12px; line-height: 1.6; }
    .json-key { color: #818cf8; }
    .json-string { color: #34d399; }
    .json-number { color: #fb923c; }
    .json-bool { color: #f472b6; }
    .json-null { color: #94a3b8; }
  </style>
</head>
<body>
<div id="app">Loading FlowGraph...</div>
<div id="toast-container"></div>
<script>
// ============================================================
// FlowGraph Application — Full SPA
// ============================================================

// Custom canvas-based workflow builder (no React dependency)

// ---- Utilities ----
const api = axios.create({ baseURL: '/api' })
let _view = 'dashboard'
let _state = {}
let _listeners = []

function getState() { return _state }
function setState(partial) {
  _state = { ..._state, ...partial }
  _listeners.forEach(fn => fn(_state))
}
function subscribe(fn) {
  _listeners.push(fn)
  return () => { _listeners = _listeners.filter(l => l !== fn) }
}

function toast(msg, type = 'info', icon = '') {
  const tc = document.getElementById('toast-container')
  const el = document.createElement('div')
  el.className = \`toast \${type}\`
  const icons = { success: 'fa-check-circle', error: 'fa-times-circle', info: 'fa-info-circle', warning: 'fa-exclamation-triangle' }
  el.innerHTML = \`<i class="fas \${icon || icons[type]}" style="color: var(--\${type === 'warning' ? 'warning' : type === 'error' ? 'danger' : type === 'success' ? 'success' : 'info'})"></i><span>\${msg}</span>\`
  tc.appendChild(el)
  setTimeout(() => { el.style.animation = 'none'; el.style.opacity = '0'; el.style.transform = 'translateX(100%)'; el.style.transition = 'all .3s'; setTimeout(() => el.remove(), 300) }, 3500)
}

function fmtTime(iso) { return iso ? dayjs(iso).fromNow() : '—' }
function fmtDuration(a, b) {
  if (!a || !b) return '—'
  const ms = new Date(b) - new Date(a)
  if (ms < 1000) return \`\${ms}ms\`
  if (ms < 60000) return \`\${(ms/1000).toFixed(1)}s\`
  return \`\${Math.floor(ms/60000)}m \${Math.floor((ms%60000)/1000)}s\`
}

function getStatusBadge(status) {
  const map = {
    COMPLETED: { cls: 'badge-success', icon: 'fa-check', label: 'Completed' },
    FAILED: { cls: 'badge-danger', icon: 'fa-times', label: 'Failed' },
    RUNNING: { cls: 'badge-info', icon: 'fa-spinner fa-spin', label: 'Running' },
    PENDING: { cls: 'badge-gray', icon: 'fa-clock', label: 'Pending' },
    TIMEOUT: { cls: 'badge-warning', icon: 'fa-exclamation', label: 'Timeout' },
    SKIPPED: { cls: 'badge-gray', icon: 'fa-minus', label: 'Skipped' },
  }
  const m = map[status] || { cls: 'badge-gray', icon: 'fa-circle', label: status }
  return \`<span class="badge \${m.cls}"><i class="fas \${m.icon}" style="font-size:10px;margin-right:4px"></i>\${m.label}</span>\`
}

function getTriggerIcon(type) {
  const icons = {
    SCHEDULE: 'fa-clock', WEBHOOK: 'fa-bolt', EXTENSION_BROWSER: 'fa-puzzle-piece',
    EXTENSION_VSCODE: 'fa-code', MANUAL: 'fa-hand-pointer'
  }
  return icons[type] || 'fa-circle'
}

function renderJSON(obj, indent = 0) {
  if (obj === null) return \`<span class="json-null">null</span>\`
  if (typeof obj === 'boolean') return \`<span class="json-bool">\${obj}</span>\`
  if (typeof obj === 'number') return \`<span class="json-number">\${obj}</span>\`
  if (typeof obj === 'string') return \`<span class="json-string">"\${obj}"</span>\`
  if (Array.isArray(obj)) {
    if (obj.length === 0) return '[]'
    const items = obj.map(v => \`  \${renderJSON(v, indent+1)}\`).join(',\\n')
    return \`[\\n\${items}\\n]\`
  }
  if (typeof obj === 'object') {
    const keys = Object.keys(obj)
    if (keys.length === 0) return '{}'
    const items = keys.map(k => \`  <span class="json-key">"\${k}"</span>: \${renderJSON(obj[k], indent+1)}\`).join(',\\n')
    return \`{\\n\${items}\\n}\`
  }
  return String(obj)
}

// ---- Router ----
function navigate(view, params = {}) {
  _view = view
  setState({ view, params })
}

// ============================================================
// COMPONENTS
// ============================================================

function renderSidebar(user) {
  const navItems = [
    { id: 'dashboard', icon: 'fa-home', label: 'Dashboard' },
    { id: 'workflows', icon: 'fa-sitemap', label: 'Workflows' },
    { id: 'builder', icon: 'fa-project-diagram', label: 'Builder', sub: true },
    { id: 'runs', icon: 'fa-play-circle', label: 'Run History' },
    { id: 'integrations', icon: 'fa-plug', label: 'Integrations' },
    { id: 'templates', icon: 'fa-th-large', label: 'Templates' },
  ]
  const settingsItems = [
    { id: 'settings', icon: 'fa-cog', label: 'Settings' },
  ]

  return \`
    <div class="sidebar">
      <div style="padding: 20px 16px; border-bottom: 1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:10px">
          <div style="width:32px;height:32px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:8px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
            <i class="fas fa-project-diagram" style="color:white;font-size:14px"></i>
          </div>
          <div>
            <div style="font-weight:700;font-size:15px;color:var(--text)">FlowGraph</div>
            <div style="font-size:11px;color:var(--text-dim)">Visual Automation</div>
          </div>
        </div>
      </div>
      <div style="padding: 12px 0; flex: 1">
        <div style="padding: 6px 16px 6px; font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim)">Navigation</div>
        \${navItems.map(item => \`
          <div class="nav-item \${_view === item.id ? 'active' : ''}" onclick="navigate('\${item.id}'); renderApp()" data-view="\${item.id}">
            <i class="fas \${item.icon}" style="font-size:14px;width:16px;text-align:center"></i>
            <span>\${item.label}</span>
            \${item.id === 'runs' && _state.runningCount ? \`<span class="badge badge-info" style="margin-left:auto;font-size:10px">\${_state.runningCount}</span>\` : ''}
          </div>
        \`).join('')}
        <div style="margin-top:16px;padding: 6px 16px 6px; font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim)">Account</div>
        \${settingsItems.map(item => \`
          <div class="nav-item \${_view === item.id ? 'active' : ''}" onclick="navigate('\${item.id}'); renderApp()" data-view="\${item.id}">
            <i class="fas \${item.icon}" style="font-size:14px;width:16px;text-align:center"></i>
            <span>\${item.label}</span>
          </div>
        \`).join('')}
      </div>
      <div style="padding: 16px; border-top: 1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:10px">
          <div class="avatar">\${user ? user.avatar : 'U'}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${user ? user.name : 'Loading...'}</div>
            <div style="font-size:11px;color:var(--text-dim)">
              <span class="badge badge-purple" style="font-size:10px">\${user ? user.plan : ''}</span>
            </div>
          </div>
          <div class="tooltip" data-tip="Logout" style="cursor:pointer;color:var(--text-dim)" onclick="toast('Logout clicked — demo mode', 'info')">
            <i class="fas fa-sign-out-alt" style="font-size:13px"></i>
          </div>
        </div>
      </div>
    </div>
  \`
}

function renderTopbar(title, subtitle = '', actions = '') {
  return \`
    <div class="topbar">
      <div style="flex:1">
        <div style="font-size:16px;font-weight:700;color:var(--text)">\${title}</div>
        \${subtitle ? \`<div style="font-size:12px;color:var(--text-dim)">\${subtitle}</div>\` : ''}
      </div>
      \${actions}
    </div>
  \`
}

// ---- DASHBOARD ----
async function renderDashboard() {
  const [stats, runs, workflows] = await Promise.all([
    api.get('/stats').then(r => r.data),
    api.get('/runs').then(r => r.data),
    api.get('/workflows').then(r => r.data)
  ])
  const maxBar = Math.max(...stats.runsLast7Days)
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const today = new Date().getDay()
  const dayLabels = Array.from({length:7}, (_,i) => days[(today - 6 + i + 7) % 7])

  return \`
    \${renderTopbar('Dashboard', \`Welcome back! Here's what's happening.\`, \`
      <button class="btn btn-primary btn-sm" onclick="navigate('builder'); renderApp()">
        <i class="fas fa-plus"></i> New Workflow
      </button>
    \`)}
    <div style="padding:24px" class="fade-in">
      <!-- Stats Row -->
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:24px">
        <div class="stat-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
            <div style="font-size:13px;color:var(--text-muted)">Total Runs</div>
            <div style="width:32px;height:32px;background:rgba(99,102,241,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
              <i class="fas fa-play" style="color:var(--primary-light);font-size:13px"></i>
            </div>
          </div>
          <div style="font-size:28px;font-weight:700;color:var(--text);margin-bottom:6px">\${stats.totalRuns.toLocaleString()}</div>
          <span class="metric-change metric-up"><i class="fas fa-arrow-up" style="font-size:9px"></i> 12.4% this week</span>
        </div>
        <div class="stat-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
            <div style="font-size:13px;color:var(--text-muted)">Success Rate</div>
            <div style="width:32px;height:32px;background:rgba(34,197,94,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
              <i class="fas fa-check-circle" style="color:var(--success);font-size:13px"></i>
            </div>
          </div>
          <div style="font-size:28px;font-weight:700;color:var(--text);margin-bottom:6px">\${stats.successRate}%</div>
          <div class="progress-bar" style="margin-top:8px"><div class="progress-fill" style="width:\${stats.successRate}%;background:var(--success)"></div></div>
        </div>
        <div class="stat-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
            <div style="font-size:13px;color:var(--text-muted)">Avg Duration</div>
            <div style="width:32px;height:32px;background:rgba(245,158,11,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
              <i class="fas fa-stopwatch" style="color:var(--warning);font-size:13px"></i>
            </div>
          </div>
          <div style="font-size:28px;font-weight:700;color:var(--text);margin-bottom:6px">\${(stats.avgDuration/1000).toFixed(1)}s</div>
          <span class="metric-change metric-down"><i class="fas fa-arrow-down" style="font-size:9px"></i> 0.3s vs last week</span>
        </div>
        <div class="stat-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
            <div style="font-size:13px;color:var(--text-muted)">Active Workflows</div>
            <div style="width:32px;height:32px;background:rgba(59,130,246,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
              <i class="fas fa-sitemap" style="color:var(--info);font-size:13px"></i>
            </div>
          </div>
          <div style="font-size:28px;font-weight:700;color:var(--text);margin-bottom:6px">\${stats.activeWorkflows}</div>
          <span class="metric-change metric-up"><i class="fas fa-arrow-up" style="font-size:9px"></i> 1 new this week</span>
        </div>
      </div>

      <!-- Charts + Recent -->
      <div style="display:grid;grid-template-columns:1fr 1.5fr;gap:16px;margin-bottom:24px">
        <!-- Runs Chart -->
        <div class="card" style="padding:20px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <div style="font-size:15px;font-weight:600">Runs (Last 7 Days)</div>
          </div>
          <div style="display:flex;align-items:flex-end;gap:8px;height:100px;margin-bottom:8px">
            \${stats.runsLast7Days.map((v,i) => \`
              <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px">
                <div class="chart-bar" style="width:100%;height:\${Math.round((v/maxBar)*80)+4}px;background:rgba(99,102,241,0.7);border-radius:4px 4px 0 0;cursor:pointer;transition:all .2s"
                  onmouseover="this.style.background='#6366f1'" onmouseout="this.style.background='rgba(99,102,241,0.7)'"></div>
                <div style="font-size:10px;color:var(--text-dim)">\${dayLabels[i]}</div>
              </div>
            \`).join('')}
          </div>
          <div style="display:flex;justify-content:space-between;margin-top:8px">
            <div style="font-size:12px;color:var(--text-dim)">Total: <span style="color:var(--text)">\${stats.runsLast7Days.reduce((a,b)=>a+b,0)}</span></div>
            <div style="font-size:12px;color:var(--text-dim)">Peak: <span style="color:var(--text)">\${maxBar}</span></div>
          </div>
        </div>

        <!-- Top Workflows -->
        <div class="card" style="padding:20px">
          <div style="font-size:15px;font-weight:600;margin-bottom:16px">Top Performing Workflows</div>
          \${stats.topWorkflows.map(wf => \`
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
              <div style="flex:1">
                <div style="font-size:13px;color:var(--text);margin-bottom:4px">\${wf.name}</div>
                <div class="progress-bar"><div class="progress-fill" style="width:\${wf.successRate}%;background:\${wf.successRate > 95 ? 'var(--success)' : wf.successRate > 80 ? 'var(--warning)' : 'var(--danger)'}"></div></div>
              </div>
              <div style="text-align:right;min-width:80px">
                <div style="font-size:13px;font-weight:600;color:var(--text)">\${wf.runs} runs</div>
                <div style="font-size:11px;color:\${wf.successRate > 95 ? 'var(--success)' : 'var(--warning)' }">\${wf.successRate}%</div>
              </div>
            </div>
          \`).join('')}
        </div>
      </div>

      <!-- Recent Activity + Workflows -->
      <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:16px">
        <!-- Recent Runs -->
        <div class="card">
          <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">
            <div style="font-size:15px;font-weight:600">Recent Runs</div>
            <button class="btn btn-ghost btn-sm" onclick="navigate('runs');renderApp()">View All <i class="fas fa-arrow-right" style="font-size:11px"></i></button>
          </div>
          \${runs.runs.slice(0,4).map(run => \`
            <div class="table-row" style="grid-template-columns:1fr auto auto;align-items:center;cursor:pointer" onclick="navigate('run-detail', {runId:'\${run.id}'});renderApp()">
              <div>
                <div style="font-size:13px;color:var(--text);margin-bottom:2px">\${run.workflowName}</div>
                <div style="font-size:11px;color:var(--text-dim)">
                  <i class="fas fa-clock" style="font-size:10px"></i> \${fmtTime(run.startedAt)}
                  · \${fmtDuration(run.startedAt, run.completedAt)}
                </div>
              </div>
              \${getStatusBadge(run.status)}
              <i class="fas fa-chevron-right" style="color:var(--text-dim);font-size:11px"></i>
            </div>
          \`).join('')}
        </div>

        <!-- Quick Actions -->
        <div class="card" style="padding:20px">
          <div style="font-size:15px;font-weight:600;margin-bottom:16px">Quick Actions</div>
          <div style="display:flex;flex-direction:column;gap:10px">
            <button class="btn btn-outline" style="justify-content:flex-start;gap:12px;padding:12px 16px" onclick="navigate('builder');renderApp()">
              <div style="width:32px;height:32px;background:rgba(99,102,241,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
                <i class="fas fa-plus" style="color:var(--primary-light)"></i>
              </div>
              <div style="text-align:left">
                <div style="font-weight:600;font-size:13px">New Workflow</div>
                <div style="font-size:11px;color:var(--text-dim)">Start from scratch</div>
              </div>
            </button>
            <button class="btn btn-outline" style="justify-content:flex-start;gap:12px;padding:12px 16px" onclick="navigate('templates');renderApp()">
              <div style="width:32px;height:32px;background:rgba(34,197,94,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
                <i class="fas fa-th-large" style="color:var(--success)"></i>
              </div>
              <div style="text-align:left">
                <div style="font-weight:600;font-size:13px">Browse Templates</div>
                <div style="font-size:11px;color:var(--text-dim)">Start from a template</div>
              </div>
            </button>
            <button class="btn btn-outline" style="justify-content:flex-start;gap:12px;padding:12px 16px" onclick="navigate('integrations');renderApp()">
              <div style="width:32px;height:32px;background:rgba(245,158,11,.1);border-radius:8px;display:flex;align-items:center;justify-content:center">
                <i class="fas fa-plug" style="color:var(--warning)"></i>
              </div>
              <div style="text-align:left">
                <div style="font-weight:600;font-size:13px">Connect Service</div>
                <div style="font-size:11px;color:var(--text-dim)">Add integration</div>
              </div>
            </button>
          </div>
          <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px">Keyboard Shortcuts</div>
            <div style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--text-muted)">
              <div style="display:flex;justify-content:space-between"><span>New Workflow</span><kbd class="kbd">⌘ N</kbd></div>
              <div style="display:flex;justify-content:space-between"><span>Save</span><kbd class="kbd">⌘ S</kbd></div>
              <div style="display:flex;justify-content:space-between"><span>Run Workflow</span><kbd class="kbd">Space</kbd></div>
              <div style="display:flex;justify-content:space-between"><span>Close Panel</span><kbd class="kbd">Esc</kbd></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  \`
}

// ---- WORKFLOWS LIST ----
async function renderWorkflows() {
  const data = await api.get('/workflows').then(r => r.data)
  return \`
    \${renderTopbar('Workflows', \`\${data.total} workflows\`, \`
      <div style="display:flex;gap:8px">
        <input class="input-field" placeholder="Search workflows..." style="width:220px" id="wf-search" oninput="filterWorkflows(this.value)" />
        <button class="btn btn-primary btn-sm" onclick="navigate('builder');renderApp()"><i class="fas fa-plus"></i> New Workflow</button>
      </div>
    \`)}
    <div style="padding:24px" class="fade-in">
      <div id="workflow-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px">
        \${data.workflows.map(wf => renderWorkflowCard(wf)).join('')}
      </div>
      \${data.workflows.length === 0 ? \`<div class="empty-state"><i class="fas fa-sitemap" style="font-size:48px;margin-bottom:16px;opacity:.3"></i><div style="font-size:18px;font-weight:600;margin-bottom:8px">No workflows yet</div><div style="color:var(--text-dim);margin-bottom:20px">Create your first workflow to get started</div><button class="btn btn-primary" onclick="navigate('builder');renderApp()"><i class="fas fa-plus"></i> Create Workflow</button></div>\` : ''}
    </div>
  \`
}

function renderWorkflowCard(wf) {
  const triggerColors = {
    SCHEDULE: '#f59e0b', WEBHOOK: '#3b82f6', EXTENSION_BROWSER: '#8b5cf6',
    EXTENSION_VSCODE: '#06b6d4', MANUAL: '#6b7280'
  }
  const nodeCount = wf.graph?.nodes?.length || 0
  return \`
    <div class="workflow-card" onclick="navigate('builder',{workflowId:'\${wf.id}'});renderApp()">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
        <div>
          <div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:4px">\${wf.name}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="badge" style="background:rgba(\${triggerColors[wf.triggerType] ? triggerColors[wf.triggerType].replace('#','') : '100,116,139'},.15);color:\${triggerColors[wf.triggerType] || '#94a3b8'};font-size:10px">
              <i class="fas \${getTriggerIcon(wf.triggerType)}" style="margin-right:4px;font-size:9px"></i>\${wf.triggerType.replace('_', ' ')}
            </span>
            <span class="badge badge-gray" style="font-size:10px">v\${wf.version}</span>
            \${nodeCount > 0 ? \`<span class="badge badge-gray" style="font-size:10px">\${nodeCount} nodes</span>\` : ''}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="tooltip" data-tip="\${wf.isActive ? 'Active' : 'Inactive'}" style="width:8px;height:8px;border-radius:50%;background:\${wf.isActive ? 'var(--success)' : '#4b5563'};\${wf.isActive ? 'box-shadow:0 0 6px var(--success)' : ''}"></div>
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--text-dim)">
        <span><i class="fas fa-clock" style="font-size:10px;margin-right:4px"></i>Updated \${fmtTime(wf.updatedAt)}</span>
        <div style="display:flex;gap:6px" onclick="event.stopPropagation()">
          <button class="btn btn-ghost btn-sm" onclick="navigate('runs',{workflowId:'\${wf.id}'});renderApp()" style="font-size:11px;padding:4px 8px">
            <i class="fas fa-history"></i> Runs
          </button>
          <button class="btn btn-ghost btn-sm" onclick="toggleWorkflow('\${wf.id}',\${!wf.isActive})" style="font-size:11px;padding:4px 8px">
            <i class="fas fa-\${wf.isActive ? 'pause' : 'play'}"></i>
          </button>
          <button class="btn btn-danger btn-sm" onclick="deleteWorkflow('\${wf.id}')" style="font-size:11px;padding:4px 8px">
            <i class="fas fa-trash"></i>
          </button>
        </div>
      </div>
    </div>
  \`
}

async function toggleWorkflow(id, active) {
  await api.put(\`/workflows/\${id}\`, { isActive: active })
  toast(\`Workflow \${active ? 'activated' : 'paused'}\`, 'success')
  renderApp()
}

async function deleteWorkflow(id) {
  if (!confirm('Delete this workflow? This cannot be undone.')) return
  await api.delete(\`/workflows/\${id}\`)
  toast('Workflow deleted', 'success')
  renderApp()
}

function filterWorkflows(q) {
  const cards = document.querySelectorAll('.workflow-card')
  cards.forEach(card => {
    const name = card.querySelector('div').textContent.toLowerCase()
    card.style.display = name.includes(q.toLowerCase()) ? '' : 'none'
  })
}

// ---- WORKFLOW BUILDER ----
let builderWorkflow = null
let builderNodes = []
let builderEdges = []
let selectedNode = null
let builderDirty = false

async function renderBuilder() {
  const wfId = _state.params?.workflowId
  if (wfId) {
    builderWorkflow = await api.get(\`/workflows/\${wfId}\`).then(r => r.data)
    builderNodes = builderWorkflow.graph?.nodes || []
    builderEdges = builderWorkflow.graph?.edges || []
  } else {
    builderWorkflow = null
    builderNodes = []
    builderEdges = []
  }
  selectedNode = null

  return \`
    <div style="display:flex;height:calc(100vh - 56px)">
      <!-- Node Palette -->
      <div style="width:220px;border-right:1px solid var(--border);background:var(--surface);overflow-y:auto;flex-shrink:0">
        <div style="padding:12px 16px;font-size:12px;font-weight:600;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em">Node Types</div>

        <div style="padding:0 12px 12px">
          <div style="font-size:11px;font-weight:600;color:var(--text-dim);margin-bottom:8px;padding-left:4px">TRIGGERS</div>
          \${[
            { type:'trigger', sub:'SCHEDULE', icon:'fa-clock', label:'Schedule', color:'#c4b5fd', bg:'rgba(139,92,246,.1)' },
            { type:'trigger', sub:'WEBHOOK', icon:'fa-bolt', label:'Webhook', color:'#c4b5fd', bg:'rgba(139,92,246,.1)' },
            { type:'trigger', sub:'EXTENSION_BROWSER', icon:'fa-puzzle-piece', label:'Browser Ext', color:'#c4b5fd', bg:'rgba(139,92,246,.1)' },
            { type:'trigger', sub:'MANUAL', icon:'fa-hand-pointer', label:'Manual', color:'#c4b5fd', bg:'rgba(139,92,246,.1)' },
          ].map(n => \`
            <div class="node-palette-item" draggable="true" style="margin-bottom:6px"
              ondragstart="startDrag(event, '\${n.type}', '\${n.sub}', '\${n.label}')"
              onclick="addNodeToCanvas('\${n.type}', '\${n.sub}', '\${n.label}')">
              <div style="width:26px;height:26px;background:\${n.bg};border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <i class="fas \${n.icon}" style="color:\${n.color};font-size:11px"></i>
              </div>
              <span style="color:var(--text)">\${n.label}</span>
            </div>
          \`).join('')}

          <div style="font-size:11px;font-weight:600;color:var(--text-dim);margin-top:12px;margin-bottom:8px;padding-left:4px">ACTIONS</div>
          \${[
            { type:'action', sub:'notion', icon:'fa-book', label:'Notion', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
            { type:'action', sub:'google', icon:'fab fa-google', label:'Google', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
            { type:'action', sub:'slack', icon:'fab fa-slack', label:'Slack', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
            { type:'action', sub:'github', icon:'fab fa-github', label:'GitHub', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
            { type:'action', sub:'http', icon:'fa-globe', label:'HTTP Request', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
            { type:'action', sub:'email', icon:'fa-envelope', label:'Email', color:'#93c5fd', bg:'rgba(59,130,246,.1)' },
          ].map(n => \`
            <div class="node-palette-item" draggable="true" style="margin-bottom:6px"
              ondragstart="startDrag(event, '\${n.type}', '\${n.sub}', '\${n.label}')"
              onclick="addNodeToCanvas('\${n.type}', '\${n.sub}', '\${n.label}')">
              <div style="width:26px;height:26px;background:\${n.bg};border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <i class="\${n.icon.startsWith('fab') ? n.icon : 'fas ' + n.icon}" style="color:\${n.color};font-size:11px"></i>
              </div>
              <span style="color:var(--text)">\${n.label}</span>
            </div>
          \`).join('')}

          <div style="font-size:11px;font-weight:600;color:var(--text-dim);margin-top:12px;margin-bottom:8px;padding-left:4px">LOGIC</div>
          \${[
            { type:'condition', sub:'equals', icon:'fa-code-branch', label:'Condition', color:'#a3e635', bg:'rgba(163,230,53,.1)' },
            { type:'transform', sub:'map', icon:'fa-exchange-alt', label:'Transform', color:'#fbbf24', bg:'rgba(251,191,36,.1)' },
            { type:'transform', sub:'filter', icon:'fa-filter', label:'Filter', color:'#fbbf24', bg:'rgba(251,191,36,.1)' },
            { type:'transform', sub:'delay', icon:'fa-hourglass-half', label:'Delay', color:'#fbbf24', bg:'rgba(251,191,36,.1)' },
          ].map(n => \`
            <div class="node-palette-item" draggable="true" style="margin-bottom:6px"
              ondragstart="startDrag(event, '\${n.type}', '\${n.sub}', '\${n.label}')"
              onclick="addNodeToCanvas('\${n.type}', '\${n.sub}', '\${n.label}')">
              <div style="width:26px;height:26px;background:\${n.bg};border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <i class="fas \${n.icon}" style="color:\${n.color};font-size:11px"></i>
              </div>
              <span style="color:var(--text)">\${n.label}</span>
            </div>
          \`).join('')}
        </div>
      </div>

      <!-- Canvas Area -->
      <div style="flex:1;position:relative;overflow:hidden">
        <!-- Builder Topbar -->
        <div style="height:48px;background:var(--surface);border-bottom:1px solid var(--border);display:flex;align-items:center;padding:0 16px;gap:8px">
          <button class="btn btn-ghost btn-sm" onclick="navigate('workflows');renderApp()">
            <i class="fas fa-arrow-left"></i> Workflows
          </button>
          <div style="width:1px;height:20px;background:var(--border)"></div>
          <input id="wf-name" class="input-field" value="\${builderWorkflow?.name || 'Untitled Workflow'}" style="font-weight:600;background:transparent;border:none;font-size:14px;padding:0;width:200px" onchange="builderDirty=true" />
          <div style="flex:1"></div>
          <div style="display:flex;gap:4px">
            <select class="input-field btn-sm" id="wf-trigger-type" style="font-size:12px;width:auto" onchange="builderDirty=true">
              \${['SCHEDULE','WEBHOOK','EXTENSION_BROWSER','EXTENSION_VSCODE','MANUAL'].map(t => \`<option value="\${t}" \${builderWorkflow?.triggerType === t ? 'selected' : ''}>\${t.replace('_',' ')}</option>\`).join('')}
            </select>
          </div>
          <div style="width:1px;height:20px;background:var(--border)"></div>
          <button class="btn btn-ghost btn-sm" onclick="clearCanvas()"><i class="fas fa-trash"></i> Clear</button>
          <button class="btn btn-outline btn-sm" onclick="saveWorkflow()"><i class="fas fa-save"></i> Save</button>
          <button class="btn btn-primary btn-sm" onclick="runWorkflow()"><i class="fas fa-play"></i> Run</button>
        </div>

        <!-- Flow Canvas -->
        <div id="flow-canvas" style="width:100%;height:calc(100vh - 104px);position:relative;background:#0d0d15;overflow:hidden"
          ondragover="event.preventDefault()" ondrop="handleDrop(event)">
          <div id="canvas-nodes" style="position:absolute;inset:0">
            \${builderNodes.length === 0 ? \`
              <div class="empty-state" style="position:absolute;inset:0;pointer-events:none">
                <div style="width:80px;height:80px;border:2px dashed var(--border);border-radius:16px;display:flex;align-items:center;justify-content:center;margin-bottom:20px">
                  <i class="fas fa-project-diagram" style="font-size:28px;opacity:.3"></i>
                </div>
                <div style="font-size:18px;font-weight:600;margin-bottom:8px">Empty Canvas</div>
                <div style="color:var(--text-dim)">Drag nodes from the palette or click to add</div>
              </div>
            \` : renderCanvasNodes()}
          </div>
          <!-- Grid background -->
          <svg style="position:absolute;inset:0;pointer-events:none;z-index:0" width="100%" height="100%">
            <defs>
              <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnCoordinate">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1a1a2e" stroke-width="1"/>
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)"/>
            \${renderEdges()}
          </svg>
        </div>
      </div>

      <!-- Properties Panel -->
      <div id="node-panel" class="panel" style="width:\${selectedNode ? '300px' : '0'};transition:width .2s;overflow:hidden;flex-shrink:0">
        \${selectedNode ? renderNodePanel(selectedNode) : ''}
      </div>
    </div>
  \`
}

function renderCanvasNodes() {
  return builderNodes.map(node => {
    const typeColors = {
      trigger: { header: 'linear-gradient(135deg,#1a1032,#2d1b69)', border: '#4c1d95', color: '#c4b5fd', icon: 'fa-bolt' },
      action: { header: 'linear-gradient(135deg,#0c2340,#1e3a6e)', border: '#1e40af', color: '#93c5fd', icon: 'fa-play' },
      condition: { header: 'linear-gradient(135deg,#1a2400,#2d4100)', border: '#3d6b00', color: '#a3e635', icon: 'fa-code-branch' },
      transform: { header: 'linear-gradient(135deg,#1a1000,#3b2800)', border: '#78350f', color: '#fbbf24', icon: 'fa-exchange-alt' },
    }
    const style = typeColors[node.type] || typeColors.action
    const isSelected = selectedNode?.id === node.id
    return \`
      <div class="custom-node" id="node-\${node.id}" style="position:absolute;left:\${node.position.x}px;top:\${node.position.y}px;min-width:180px;cursor:pointer;z-index:10;\${isSelected ? 'filter:drop-shadow(0 0 8px rgba(99,102,241,.6))' : ''}"
        onclick="selectNode('\${node.id}')"
        onmousedown="startNodeDrag(event,'\${node.id}')">
        <div class="custom-node-header" style="background:\${style.header};border:1px solid \${style.border};border-radius:10px 10px 0 0">
          <i class="fas \${getNodeIcon(node)}" style="color:\${style.color};font-size:12px"></i>
          <span style="font-size:12px;color:\${style.color}">\${node.data.label}</span>
          <button onclick="event.stopPropagation();deleteNode('\${node.id}')" style="margin-left:auto;background:none;border:none;color:rgba(255,255,255,.3);cursor:pointer;font-size:10px;padding:0" class="btn-delete-node">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="custom-node-body">
          \${getNodeDescription(node)}
        </div>
        <!-- Source Handle -->
        <div style="position:absolute;right:-6px;top:50%;transform:translateY(-50%);width:12px;height:12px;background:#4f46e5;border:2px solid #0d0d15;border-radius:50%;cursor:crosshair" 
          class="handle-out" id="handle-out-\${node.id}" title="Drag to connect"></div>
        <!-- Target Handle -->
        <div style="position:absolute;left:-6px;top:50%;transform:translateY(-50%);width:12px;height:12px;background:#22c55e;border:2px solid #0d0d15;border-radius:50%;cursor:crosshair"
          class="handle-in" id="handle-in-\${node.id}" title="Drop to connect"></div>
      </div>
    \`
  }).join('')
}

function getNodeIcon(node) {
  const icons = {
    trigger: { SCHEDULE: 'fa-clock', WEBHOOK: 'fa-bolt', EXTENSION_BROWSER: 'fa-puzzle-piece', MANUAL: 'fa-hand-pointer', default: 'fa-bolt' },
    action: { notion: 'fa-book', google: 'fa-google', slack: 'fa-hashtag', github: 'fa-code-branch', http: 'fa-globe', email: 'fa-envelope', default: 'fa-play' },
    condition: { default: 'fa-code-branch' },
    transform: { default: 'fa-exchange-alt' }
  }
  const typeIcons = icons[node.type] || {}
  return typeIcons[node.data.config?.service || node.data.triggerType || node.data.service || ''] || typeIcons.default || 'fa-circle'
}

function getNodeDescription(node) {
  if (node.type === 'trigger') {
    if (node.data.triggerType === 'SCHEDULE') return \`<div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-clock" style="margin-right:4px"></i>\${node.data.config?.cron || 'Every day at 9am'}</div>\`
    if (node.data.triggerType === 'WEBHOOK') return \`<div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-link" style="margin-right:4px"></i>POST /webhook/...</div>\`
  }
  if (node.type === 'action') return \`<div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-cube" style="margin-right:4px"></i>\${node.data.service || 'Configure action'} · \${node.data.action || 'select method'}</div>\`
  if (node.type === 'condition') return \`<div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-question" style="margin-right:4px"></i>\${node.data.config?.field || 'field'} \${node.data.conditionType || '='} \${node.data.config?.value || 'value'}</div>\`
  if (node.type === 'transform') return \`<div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-code" style="margin-right:4px"></i>\${node.data.transformType || 'map'} transformation</div>\`
  return ''
}

function renderEdges() {
  return builderEdges.map(edge => {
    const from = builderNodes.find(n => n.id === edge.source)
    const to = builderNodes.find(n => n.id === edge.target)
    if (!from || !to) return ''
    const x1 = from.position.x + 186, y1 = from.position.y + 44
    const x2 = to.position.x - 6, y2 = to.position.y + 44
    const cx = (x1 + x2) / 2
    return \`<g>
      <path d="M\${x1},\${y1} C\${cx},\${y1} \${cx},\${y2} \${x2},\${y2}" fill="none" stroke="#4f46e5" stroke-width="2" stroke-dasharray="\${edge.label ? '6,3' : ''}" />
      \${edge.label ? \`<text x="\${cx}" y="\${(y1+y2)/2 - 6}" fill="#6b7280" font-size="11" text-anchor="middle">\${edge.label}</text>\` : ''}
      <circle cx="\${x2}" cy="\${y2}" r="4" fill="#4f46e5"/>
    </g>\`
  }).join('')
}

// Node drag on canvas
let _dragging = null, _dragOffset = { x: 0, y: 0 }
function startNodeDrag(e, id) {
  if (e.target.classList.contains('btn-delete-node') || e.target.closest('.btn-delete-node')) return
  e.stopPropagation()
  const node = builderNodes.find(n => n.id === id)
  if (!node) return
  const canvas = document.getElementById('flow-canvas')
  const cr = canvas.getBoundingClientRect()
  _dragging = id
  _dragOffset = { x: e.clientX - cr.left - node.position.x, y: e.clientY - cr.top - node.position.y }
  document.onmousemove = (ev) => {
    if (!_dragging) return
    const cr2 = document.getElementById('flow-canvas').getBoundingClientRect()
    const n = builderNodes.find(n => n.id === _dragging)
    if (!n) return
    n.position.x = Math.max(0, ev.clientX - cr2.left - _dragOffset.x)
    n.position.y = Math.max(0, ev.clientY - cr2.top - _dragOffset.y)
    const el = document.getElementById(\`node-\${_dragging}\`)
    if (el) { el.style.left = n.position.x + 'px'; el.style.top = n.position.y + 'px' }
    const svg = document.querySelector('#flow-canvas svg')
    if (svg) svg.innerHTML = svg.children[0].outerHTML + renderEdges()
    builderDirty = true
  }
  document.onmouseup = () => { _dragging = null; document.onmousemove = null; document.onmouseup = null }
}

function startDrag(e, type, sub, label) {
  e.dataTransfer.setData('nodeType', type)
  e.dataTransfer.setData('nodeSub', sub)
  e.dataTransfer.setData('nodeLabel', label)
}

function handleDrop(e) {
  e.preventDefault()
  const type = e.dataTransfer.getData('nodeType')
  const sub = e.dataTransfer.getData('nodeSub')
  const label = e.dataTransfer.getData('nodeLabel')
  if (!type) return
  const canvas = document.getElementById('flow-canvas')
  const cr = canvas.getBoundingClientRect()
  const x = e.clientX - cr.left - 90
  const y = e.clientY - cr.top - 44
  addNodeToCanvas(type, sub, label, x, y)
}

function addNodeToCanvas(type, sub, label, x, y) {
  const id = \`\${type}_\${Date.now()}\`
  const pos = { x: x ?? (100 + builderNodes.length * 220), y: y ?? (200 + Math.random() * 100) }
  const data = { label }
  if (type === 'trigger') data.triggerType = sub
  if (type === 'action') { data.service = sub; data.action = 'select_action' }
  if (type === 'condition') data.conditionType = sub
  if (type === 'transform') data.transformType = sub
  data.config = {}
  builderNodes.push({ id, type, position: pos, data })
  builderDirty = true
  refreshCanvas()
  toast(\`Added \${label} node\`, 'success')
}

function deleteNode(id) {
  builderNodes = builderNodes.filter(n => n.id !== id)
  builderEdges = builderEdges.filter(e => e.source !== id && e.target !== id)
  if (selectedNode?.id === id) selectedNode = null
  builderDirty = true
  refreshCanvas()
}

function selectNode(id) {
  selectedNode = builderNodes.find(n => n.id === id)
  refreshCanvas()
}

function refreshCanvas() {
  const container = document.getElementById('flow-canvas')
  if (!container) return
  const nodesEl = container.querySelector('#canvas-nodes')
  if (nodesEl) {
    if (builderNodes.length === 0) {
      nodesEl.innerHTML = \`<div class="empty-state" style="position:absolute;inset:0;pointer-events:none">
        <div style="width:80px;height:80px;border:2px dashed var(--border);border-radius:16px;display:flex;align-items:center;justify-content:center;margin-bottom:20px"><i class="fas fa-project-diagram" style="font-size:28px;opacity:.3"></i></div>
        <div style="font-size:18px;font-weight:600;margin-bottom:8px">Empty Canvas</div>
        <div style="color:var(--text-dim)">Drag nodes from the palette or click to add</div>
      </div>\`
    } else {
      nodesEl.innerHTML = renderCanvasNodes()
    }
  }
  const svg = container.querySelector('svg')
  if (svg) {
    const defs = svg.querySelector('defs')
    svg.innerHTML = (defs ? defs.outerHTML : '') + renderEdges()
  }
  const panel = document.getElementById('node-panel')
  if (panel) {
    panel.style.width = selectedNode ? '300px' : '0'
    panel.innerHTML = selectedNode ? renderNodePanel(selectedNode) : ''
  }
}

function clearCanvas() {
  if (builderNodes.length === 0) return
  if (!confirm('Clear all nodes from canvas?')) return
  builderNodes = []; builderEdges = []; selectedNode = null; builderDirty = true
  refreshCanvas()
}

async function saveWorkflow() {
  const name = document.getElementById('wf-name')?.value || 'Untitled Workflow'
  const triggerType = document.getElementById('wf-trigger-type')?.value || 'MANUAL'
  const payload = { name, triggerType, graph: { nodes: builderNodes, edges: builderEdges } }
  try {
    if (builderWorkflow?.id) {
      await api.put(\`/workflows/\${builderWorkflow.id}\`, payload)
      toast('Workflow saved successfully!', 'success')
    } else {
      const res = await api.post('/workflows', payload)
      builderWorkflow = res.data
      navigate('builder', { workflowId: res.data.id })
      toast('Workflow created!', 'success')
    }
    builderDirty = false
  } catch (e) {
    toast('Failed to save workflow', 'error')
  }
}

async function runWorkflow() {
  if (builderNodes.length === 0) { toast('Add at least one node to run', 'warning'); return }
  await saveWorkflow()
  toast('Workflow started! Check Run History for status.', 'info')
  navigate('runs'); renderApp()
}

function renderNodePanel(node) {
  const configs = {
    trigger: {
      SCHEDULE: \`<div><label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Cron Expression</label><input class="input-field" placeholder="0 9 * * 1-5" value="\${node.data.config?.cron || ''}" onchange="updateNodeConfig('\${node.id}','cron',this.value)" /></div>
        <div style="margin-top:12px;font-size:11px;color:var(--text-dim)">Common schedules:<br><code style="color:var(--primary-light)">0 9 * * 1-5</code> — weekdays 9am<br><code style="color:var(--primary-light)">*/30 * * * *</code> — every 30 min<br><code style="color:var(--primary-light)">0 0 * * *</code> — daily midnight</div>\`,
      WEBHOOK: \`<div><label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Webhook URL</label><div class="input-field" style="background:var(--surface-3);color:var(--text-dim);font-family:monospace;font-size:11px">POST /api/webhook/\${node.id}</div></div>
        <div style="margin-top:12px"><label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">HTTP Method</label><select class="input-field" style="font-size:12px"><option>POST</option><option>GET</option><option>PUT</option></select></div>\`,
      EXTENSION_BROWSER: \`<div style="font-size:12px;color:var(--text-muted)"><i class="fas fa-puzzle-piece" style="margin-right:6px"></i>Triggered by Browser Extension.<br><br>Install the FlowGraph Chrome/Firefox extension to capture page context.</div>\`,
      MANUAL: \`<div style="font-size:12px;color:var(--text-muted)">Triggered manually via dashboard or API key.</div>\`,
    },
    action: \`<div>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Service</label>
      <select class="input-field" style="font-size:12px;margin-bottom:12px" onchange="updateNodeData('\${node.id}','service',this.value)">
        \${['notion','google','slack','github','http','email','linear'].map(s=>\`<option value="\${s}" \${node.data.service===s?'selected':''}>\${s.charAt(0).toUpperCase()+s.slice(1)}</option>\`).join('')}
      </select>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Action</label>
      <select class="input-field" style="font-size:12px;margin-bottom:12px" onchange="updateNodeData('\${node.id}','action',this.value)">
        <option value="query_database">Query Database</option>
        <option value="create_page">Create Page</option>
        <option value="update_page">Update Page</option>
        <option value="post_message">Post Message</option>
        <option value="send_email">Send Email</option>
        <option value="http_get">HTTP GET</option>
        <option value="http_post">HTTP POST</option>
        <option value="create_issue">Create Issue</option>
      </select>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Notes</label>
      <textarea class="input-field" rows="3" placeholder="Optional notes..." style="resize:vertical;font-size:12px"></textarea>
    </div>\`,
    condition: \`<div>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Field Path</label>
      <input class="input-field" placeholder="e.g. data.status" value="\${node.data.config?.field||''}" style="margin-bottom:12px" onchange="updateNodeConfig('\${node.id}','field',this.value)" />
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Operator</label>
      <select class="input-field" style="font-size:12px;margin-bottom:12px">
        <option>equals</option><option>not equals</option><option>contains</option>
        <option>greater than</option><option>less than</option><option>exists</option>
      </select>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Value</label>
      <input class="input-field" placeholder="e.g. opened" value="\${node.data.config?.value||''}" onchange="updateNodeConfig('\${node.id}','value',this.value)" />
      <div style="margin-top:12px;font-size:11px;color:var(--text-dim)">True branch → success path<br>False branch → alternative path</div>
    </div>\`,
    transform: \`<div>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Transform Type</label>
      <select class="input-field" style="font-size:12px;margin-bottom:12px">
        <option>map</option><option>filter</option><option>reduce</option><option>template</option><option>parse JSON</option>
      </select>
      <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Template / Expression</label>
      <textarea class="input-field" rows="4" placeholder="{{title}} - {{status}}" style="resize:vertical;font-size:12px;font-family:monospace">\${node.data.config?.template||''}</textarea>
      <div style="margin-top:8px;font-size:11px;color:var(--text-dim)">Use <code style="color:var(--primary-light)">{{field}}</code> for interpolation</div>
    </div>\`
  }
  const configHtml = node.type === 'trigger'
    ? (configs.trigger[node.data.triggerType] || '')
    : (configs[node.type] || '')

  return \`
    <div style="padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <div style="font-size:14px;font-weight:600">Node Properties</div>
        <button class="btn btn-ghost btn-sm" onclick="selectedNode=null;refreshCanvas()" style="padding:4px 8px;font-size:11px"><i class="fas fa-times"></i></button>
      </div>
      <div style="margin-bottom:16px">
        <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em">Label</label>
        <input class="input-field" value="\${node.data.label}" onchange="updateNodeData('\${node.id}','label',this.value)" style="font-size:13px;font-weight:500" />
      </div>
      <div style="margin-bottom:16px;padding-top:12px;border-top:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-dim);text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px">Configuration</div>
        \${configHtml}
      </div>
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-dim);margin-bottom:8px">NODE ID</div>
        <code style="font-size:11px;color:var(--text-dim)">\${node.id}</code>
      </div>
    </div>
  \`
}

function updateNodeData(id, key, val) {
  const node = builderNodes.find(n => n.id === id)
  if (node) { node.data[key] = val; builderDirty = true; refreshCanvas() }
}

function updateNodeConfig(id, key, val) {
  const node = builderNodes.find(n => n.id === id)
  if (node) { node.data.config = { ...(node.data.config || {}), [key]: val }; builderDirty = true }
}

// ---- RUNS ----
async function renderRuns() {
  const wfId = _state.params?.workflowId
  const data = await api.get(wfId ? \`/runs?workflowId=\${wfId}\` : '/runs').then(r => r.data)
  return \`
    \${renderTopbar('Run History', \`\${data.total} runs\`, \`
      <div style="display:flex;gap:8px;align-items:center">
        <select class="input-field" style="font-size:13px;width:auto" onchange="filterRuns(this.value)">
          <option value="">All Status</option>
          <option>COMPLETED</option><option>FAILED</option><option>RUNNING</option><option>PENDING</option>
        </select>
        <button class="btn btn-ghost btn-sm" onclick="renderApp()"><i class="fas fa-sync"></i></button>
      </div>
    \`)}
    <div class="fade-in">
      <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr 80px;padding:10px 24px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid var(--border);background:var(--surface)">
        <div>Workflow</div><div>Status</div><div>Started</div><div>Duration</div><div>Actions</div>
      </div>
      \${data.runs.map(run => \`
        <div class="table-row" style="grid-template-columns:2fr 1fr 1fr 1fr 80px;align-items:center;cursor:pointer;padding:14px 24px" onclick="navigate('run-detail',{runId:'\${run.id}'});renderApp()">
          <div>
            <div style="font-size:14px;font-weight:500;color:var(--text);margin-bottom:2px">\${run.workflowName}</div>
            <div style="font-size:11px;color:var(--text-dim);font-family:monospace">\${run.id}</div>
          </div>
          <div>\${getStatusBadge(run.status)}</div>
          <div style="font-size:13px;color:var(--text-muted)">\${fmtTime(run.startedAt)}</div>
          <div style="font-size:13px;color:var(--text-muted)">\${fmtDuration(run.startedAt, run.completedAt)}</div>
          <div style="display:flex;gap:4px" onclick="event.stopPropagation()">
            <button class="btn btn-ghost btn-sm" onclick="retryRun('\${run.id}')" title="Retry" style="padding:4px 8px"><i class="fas fa-redo"></i></button>
            <button class="btn btn-ghost btn-sm" onclick="navigate('run-detail',{runId:'\${run.id}'});renderApp()" style="padding:4px 8px"><i class="fas fa-eye"></i></button>
          </div>
        </div>
      \`).join('')}
      \${data.runs.length === 0 ? '<div class="empty-state" style="padding:60px"><i class="fas fa-history" style="font-size:48px;opacity:.3;margin-bottom:16px"></i><div>No runs yet</div></div>' : ''}
    </div>
  \`
}

async function retryRun(id) {
  await api.post(\`/runs/\${id}/retry\`)
  toast('Workflow retry started!', 'success')
  renderApp()
}

// ---- RUN DETAIL ----
async function renderRunDetail() {
  const run = await api.get(\`/runs/\${_state.params?.runId}\`).then(r => r.data)
  const dotColors = { COMPLETED: 'var(--success)', FAILED: 'var(--danger)', RUNNING: 'var(--info)', PENDING: '#4b5563', SKIPPED: '#4b5563' }
  return \`
    \${renderTopbar('Run Detail', \`\${run.workflowName}\`, \`
      <div style="display:flex;gap:8px">
        <button class="btn btn-ghost btn-sm" onclick="navigate('runs');renderApp()"><i class="fas fa-arrow-left"></i> Back</button>
        <button class="btn btn-outline btn-sm" onclick="retryRun('\${run.id}')"><i class="fas fa-redo"></i> Retry</button>
      </div>
    \`)}
    <div style="padding:24px" class="fade-in">
      <!-- Run Summary -->
      <div class="card" style="padding:20px;margin-bottom:20px;display:grid;grid-template-columns:repeat(5,1fr);gap:20px">
        <div><div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">STATUS</div>\${getStatusBadge(run.status)}</div>
        <div><div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">STARTED</div><div style="font-size:13px">\${run.startedAt ? new Date(run.startedAt).toLocaleString() : '—'}</div></div>
        <div><div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">COMPLETED</div><div style="font-size:13px">\${run.completedAt ? new Date(run.completedAt).toLocaleString() : '—'}</div></div>
        <div><div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">DURATION</div><div style="font-size:13px">\${fmtDuration(run.startedAt, run.completedAt)}</div></div>
        <div><div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">STEPS</div><div style="font-size:13px">\${run.steps.length} (\${run.steps.filter(s=>s.status==='COMPLETED').length} ok)</div></div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
        <!-- Step Timeline -->
        <div class="card" style="padding:20px">
          <div style="font-size:15px;font-weight:600;margin-bottom:16px">Step Execution</div>
          <div class="step-timeline">
            \${run.steps.map((step, i) => \`
              <div class="step-item">
                <div class="step-dot" style="background:\${dotColors[step.status] || '#4b5563'};box-shadow:\${step.status==='RUNNING' ? '0 0 8px var(--info)' : 'none'}">
                  <i class="fas \${step.status==='COMPLETED'?'fa-check':step.status==='FAILED'?'fa-times':step.status==='RUNNING'?'fa-spinner fa-spin':'fa-clock'}" style="color:white;font-size:9px"></i>
                </div>
                <div style="flex:1;cursor:pointer" onclick="toggleStepDetail('step-detail-\${i}')">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
                    <div style="font-size:13px;font-weight:500;color:var(--text)">\${step.nodeId}</div>
                    <div style="font-size:11px;color:var(--text-dim)">\${fmtDuration(step.startedAt, step.completedAt)}</div>
                  </div>
                  \${step.error ? \`<div style="font-size:11px;color:var(--danger);background:rgba(239,68,68,.05);border:1px solid rgba(239,68,68,.2);border-radius:6px;padding:6px 8px;margin-top:4px"><i class="fas fa-exclamation-triangle" style="margin-right:4px"></i>\${step.error}</div>\` : ''}
                  <div id="step-detail-\${i}" style="display:none;margin-top:8px">
                    \${step.output ? \`<div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">Output:</div><pre style="font-size:10px;color:var(--text-muted);background:var(--surface-3);border-radius:6px;padding:8px;overflow:auto;max-height:120px">\${JSON.stringify(step.output,null,2)}</pre>\` : ''}
                  </div>
                </div>
              </div>
            \`).join('')}
          </div>
        </div>

        <!-- I/O Inspector -->
        <div>
          <div class="card" style="padding:20px;margin-bottom:16px">
            <div style="font-size:15px;font-weight:600;margin-bottom:12px">Input</div>
            <div class="json-tree"><pre style="font-size:12px;overflow:auto;max-height:200px;color:var(--text-muted)">\${JSON.stringify(run.input || {}, null, 2)}</pre></div>
          </div>
          <div class="card" style="padding:20px">
            <div style="font-size:15px;font-weight:600;margin-bottom:12px">Output</div>
            <div class="json-tree"><pre style="font-size:12px;overflow:auto;max-height:200px;color:var(--text-muted)">\${JSON.stringify(run.output || {}, null, 2)}</pre></div>
          </div>
        </div>
      </div>

      <!-- Execution Log -->
      <div class="card" style="margin-top:20px">
        <div style="padding:14px 20px;border-bottom:1px solid var(--border);font-size:15px;font-weight:600">Execution Log</div>
        <div style="font-family:monospace;font-size:12px">
          \${run.steps.flatMap((step, i) => [
            \`<div class="run-log-line info">[<span style="color:#3b82f6">\${step.startedAt ? new Date(step.startedAt).toISOString() : '?'}</span>] ▶ Starting step: <span style="color:#818cf8">\${step.nodeId}</span></div>\`,
            step.status === 'COMPLETED' ? \`<div class="run-log-line success">[<span style="color:#22c55e">\${step.completedAt ? new Date(step.completedAt).toISOString() : '?'}</span>] ✓ Step completed in \${fmtDuration(step.startedAt, step.completedAt)}</div>\` : '',
            step.error ? \`<div class="run-log-line error">[ERROR] ✗ \${step.error}</div>\` : '',
          ]).join('')}
        </div>
      </div>
    </div>
  \`
}

function toggleStepDetail(id) {
  const el = document.getElementById(id)
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none'
}

// ---- INTEGRATIONS ----
async function renderIntegrations() {
  const data = await api.get('/credentials').then(r => r.data)
  const services = [
    { id: 'notion', name: 'Notion', desc: 'Sync databases, pages, and blocks', icon: 'fa-book', color: '#94a3b8', bg: 'rgba(148,163,184,.1)' },
    { id: 'google', name: 'Google', desc: 'Drive, Gmail, Calendar, Sheets', icon: 'fab fa-google', color: '#4285F4', bg: 'rgba(66,133,244,.1)' },
    { id: 'slack', name: 'Slack', desc: 'Send messages and manage channels', icon: 'fab fa-slack', color: '#4A154B', bg: 'rgba(74,21,75,.3)' },
    { id: 'github', name: 'GitHub', desc: 'Repos, PRs, issues, webhooks', icon: 'fab fa-github', color: '#f0f6fc', bg: 'rgba(240,246,252,.05)' },
    { id: 'airtable', name: 'Airtable', desc: 'Read/write bases and records', icon: 'fa-table', color: '#18BFFF', bg: 'rgba(24,191,255,.1)' },
    { id: 'linear', name: 'Linear', desc: 'Create and update issues', icon: 'fa-circle-dot', color: '#5E6AD2', bg: 'rgba(94,106,210,.1)' },
    { id: 'stripe', name: 'Stripe', desc: 'Payment events and customer data', icon: 'fab fa-stripe', color: '#635BFF', bg: 'rgba(99,91,255,.1)' },
    { id: 'sendgrid', name: 'SendGrid', desc: 'Transactional email delivery', icon: 'fa-envelope', color: '#1A82E2', bg: 'rgba(26,130,226,.1)' },
  ]
  return \`
    \${renderTopbar('Integrations', 'Manage connected services and credentials')}
    <div style="padding:24px" class="fade-in">
      <!-- Connected -->
      <div style="margin-bottom:28px">
        <div style="font-size:16px;font-weight:600;margin-bottom:16px">Connected Services</div>
        \${data.credentials.length === 0 ? '<div style="color:var(--text-dim);font-size:14px">No services connected yet.</div>' : ''}
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
          \${data.credentials.map(cred => {
            const svc = services.find(s => s.id === cred.service) || { name: cred.service, icon: 'fa-plug', color: '#94a3b8', bg: 'rgba(148,163,184,.1)' }
            return \`<div class="integration-card">
              <div style="display:flex;align-items:flex-start;gap:14px;margin-bottom:14px">
                <div style="width:44px;height:44px;background:\${svc.bg};border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                  <i class="\${svc.icon.startsWith('fab') ? svc.icon : 'fas '+svc.icon}" style="color:\${svc.color};font-size:20px"></i>
                </div>
                <div style="flex:1">
                  <div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:4px">\${svc.name}</div>
                  \${cred.status === 'expired' ? '<span class="badge badge-danger">Expired</span>' : '<span class="badge badge-success">Connected</span>'}
                </div>
              </div>
              <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px">
                <div style="margin-bottom:4px"><i class="fas fa-shield-alt" style="margin-right:4px"></i>Scopes: \${cred.scopes.join(', ')}</div>
                \${cred.expiresAt ? \`<div><i class="fas fa-clock" style="margin-right:4px"></i>Expires: \${fmtTime(cred.expiresAt)}</div>\` : '<div><i class="fas fa-infinity" style="margin-right:4px"></i>No expiry</div>'}
                <div><i class="fas fa-history" style="margin-right:4px"></i>Last used: \${fmtTime(cred.lastUsed)}</div>
              </div>
              <div style="display:flex;gap:6px">
                <button class="btn btn-outline btn-sm" onclick="reconnectService('\${cred.service}')" style="font-size:11px">
                  <i class="fas fa-sync"></i> Reconnect
                </button>
                <button class="btn btn-danger btn-sm" onclick="disconnectService('\${cred.id}')" style="font-size:11px">
                  <i class="fas fa-unlink"></i> Disconnect
                </button>
              </div>
            </div>\`
          }).join('')}
        </div>
      </div>

      <!-- Available -->
      <div>
        <div style="font-size:16px;font-weight:600;margin-bottom:16px">Available Integrations</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
          \${services.filter(s => !data.credentials.find(c => c.service === s.id)).map(svc => \`
            <div class="integration-card" style="opacity:.8">
              <div style="display:flex;align-items:center;gap:14px;margin-bottom:12px">
                <div style="width:44px;height:44px;background:\${svc.bg};border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                  <i class="\${svc.icon.startsWith('fab') ? svc.icon : 'fas '+svc.icon}" style="color:\${svc.color};font-size:20px"></i>
                </div>
                <div>
                  <div style="font-size:15px;font-weight:600;color:var(--text)">\${svc.name}</div>
                  <div style="font-size:12px;color:var(--text-dim)">\${svc.desc}</div>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" onclick="connectService('\${svc.id}')" style="width:100%;justify-content:center">
                <i class="fas fa-plus"></i> Connect \${svc.name}
              </button>
            </div>
          \`).join('')}
        </div>
      </div>
    </div>
  \`
}

async function connectService(service) {
  toast(\`Connecting \${service}... (OAuth flow in demo mode)\`, 'info')
}
async function reconnectService(service) {
  toast(\`Reconnecting \${service}...\`, 'info')
}
async function disconnectService(id) {
  if (!confirm('Disconnect this service?')) return
  await api.delete(\`/credentials/\${id}\`)
  toast('Service disconnected', 'success')
  renderApp()
}

// ---- TEMPLATES ----
async function renderTemplates() {
  const data = await api.get('/templates').then(r => r.data)
  const categories = ['All', ...new Set(data.templates.map(t => t.category))]
  let activeCategory = 'All'

  return \`
    \${renderTopbar('Template Marketplace', \`\${data.templates.length} templates · Share & discover automation workflows\`, \`
      <input class="input-field" placeholder="Search templates..." style="width:220px" oninput="filterTemplates(this.value)" />
    \`)}
    <div style="padding:24px" class="fade-in">
      <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap">
        \${categories.map(cat => \`
          <button class="btn \${cat==='All'?'btn-primary':'btn-outline'} btn-sm" id="cat-\${cat}" onclick="filterTemplateCategory('\${cat}')">
            \${cat}
          </button>
        \`).join('')}
      </div>
      <div id="template-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px">
        \${data.templates.map(t => renderTemplateCard(t)).join('')}
      </div>
    </div>
  \`
}

function renderTemplateCard(t) {
  const stars = '★'.repeat(Math.floor(t.rating)) + '☆'.repeat(5 - Math.floor(t.rating))
  const catColors = { Productivity: '#6366f1', Engineering: '#3b82f6', Data: '#22c55e', Research: '#f59e0b', DevOps: '#ef4444', Sales: '#8b5cf6', Analytics: '#06b6d4' }
  const color = catColors[t.category] || '#6366f1'
  return \`
    <div class="workflow-card" style="cursor:default" data-category="\${t.category}" data-name="\${t.name.toLowerCase()}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px">
        <span class="badge" style="background:rgba(\${color.replace('#','')},0.15);color:\${color}">\${t.category}</span>
        <span class="badge badge-gray" style="font-size:10px"><i class="fas \${getTriggerIcon(t.triggerType)}" style="margin-right:3px;font-size:9px"></i>\${t.triggerType.replace('_',' ')}</span>
      </div>
      <div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:6px">\${t.name}</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px;line-height:1.5">\${t.description}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:12px">
        \${t.tags.map(tag => \`<span class="badge badge-gray" style="font-size:10px">#\${tag}</span>\`).join('')}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div style="font-size:12px;color:var(--text-dim)">
          <span style="color:#f59e0b">\${stars}</span> \${t.rating}
          · <i class="fas fa-users" style="font-size:10px"></i> \${t.uses.toLocaleString()} uses
        </div>
        <button class="btn btn-primary btn-sm" onclick="importTemplate('\${t.id}')" style="font-size:11px">
          <i class="fas fa-download"></i> Use Template
        </button>
      </div>
    </div>
  \`
}

function filterTemplates(q) {
  document.querySelectorAll('#template-grid [data-name]').forEach(el => {
    el.style.display = el.dataset.name.includes(q.toLowerCase()) ? '' : 'none'
  })
}

function filterTemplateCategory(cat) {
  document.querySelectorAll('[id^="cat-"]').forEach(btn => btn.className = 'btn btn-outline btn-sm')
  const btn = document.getElementById(\`cat-\${cat}\`)
  if (btn) btn.className = 'btn btn-primary btn-sm'
  document.querySelectorAll('#template-grid [data-category]').forEach(el => {
    el.style.display = (cat === 'All' || el.dataset.category === cat) ? '' : 'none'
  })
}

async function importTemplate(id) {
  toast('Template imported! Opening builder...', 'success')
  navigate('builder'); renderApp()
}

// ---- SETTINGS ----
async function renderSettings() {
  const user = await api.get('/me').then(r => r.data)
  return \`
    \${renderTopbar('Settings', 'Manage your account and workspace')}
    <div style="padding:24px;max-width:800px" class="fade-in">
      <!-- Profile -->
      <div class="card" style="padding:24px;margin-bottom:20px">
        <div style="font-size:16px;font-weight:600;margin-bottom:20px">Profile</div>
        <div style="display:flex;gap:20px;margin-bottom:20px">
          <div class="avatar" style="width:64px;height:64px;font-size:20px;flex-shrink:0">\${user.avatar}</div>
          <div style="flex:1">
            <div style="margin-bottom:12px">
              <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Display Name</label>
              <input class="input-field" value="\${user.name}" style="max-width:300px" />
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Email</label>
              <input class="input-field" value="\${user.email}" style="max-width:300px" readonly />
            </div>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="toast('Profile updated!','success')">Save Changes</button>
      </div>

      <!-- Workspace -->
      <div class="card" style="padding:24px;margin-bottom:20px">
        <div style="font-size:16px;font-weight:600;margin-bottom:20px">Workspace</div>
        <div style="margin-bottom:12px">
          <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Workspace Name</label>
          <input class="input-field" value="\${user.workspace.name}" style="max-width:300px" />
        </div>
        <div style="margin-bottom:16px">
          <label style="font-size:11px;color:var(--text-dim);display:block;margin-bottom:4px">Workspace ID</label>
          <code style="font-size:12px;color:var(--text-dim)">\${user.workspace.id}</code>
        </div>
        <button class="btn btn-primary btn-sm" onclick="toast('Workspace saved!','success')">Update Workspace</button>
      </div>

      <!-- API Keys -->
      <div class="card" style="padding:24px;margin-bottom:20px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
          <div style="font-size:16px;font-weight:600">API Keys</div>
          <button class="btn btn-outline btn-sm" onclick="toast('API key generated!','success')"><i class="fas fa-plus"></i> Generate Key</button>
        </div>
        <div style="font-family:monospace;font-size:13px;padding:12px;background:var(--surface-3);border-radius:8px;border:1px solid var(--border);color:var(--text-dim)">
          fg_prod_••••••••••••••••••••••••••••••••
        </div>
        <div style="font-size:12px;color:var(--text-dim);margin-top:8px">Keep your API key secure. It grants full access to your workspace.</div>
      </div>

      <!-- Plan -->
      <div class="card" style="padding:24px;margin-bottom:20px">
        <div style="font-size:16px;font-weight:600;margin-bottom:16px">Subscription</div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px;background:var(--surface-3);border-radius:10px;border:1px solid rgba(99,102,241,.3)">
          <div>
            <div style="font-size:18px;font-weight:700;color:var(--text);margin-bottom:4px"><span class="gradient-text">Pro Plan</span></div>
            <div style="font-size:13px;color:var(--text-muted)">Unlimited workflows · 10,000 runs/mo · Priority queue</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:22px;font-weight:700;color:var(--text)">$12<span style="font-size:14px;color:var(--text-dim)">/mo</span></div>
            <button class="btn btn-outline btn-sm" onclick="toast('Billing portal opening...','info')">Manage Billing</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:12px">
          \${[['Workflows', user.stats.workflows + ' / Unlimited'],['Runs this month','248 / 10,000'],['Integrations', user.stats.activeIntegrations + ' connected']].map(([label,val])=>\`
            <div style="padding:12px;background:var(--surface-3);border-radius:8px;border:1px solid var(--border)">
              <div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">\${label}</div>
              <div style="font-size:14px;font-weight:600;color:var(--text)">\${val}</div>
            </div>
          \`).join('')}
        </div>
      </div>

      <!-- Extensions -->
      <div class="card" style="padding:24px">
        <div style="font-size:16px;font-weight:600;margin-bottom:16px">Browser & IDE Extensions</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div style="padding:16px;border:1px solid var(--border);border-radius:10px">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
              <i class="fab fa-chrome" style="font-size:24px;color:#4285F4"></i>
              <div>
                <div style="font-weight:600">Chrome Extension</div>
                <div style="font-size:11px;color:var(--text-dim)">Manifest V3</div>
              </div>
            </div>
            <button class="btn btn-outline btn-sm" style="width:100%;justify-content:center" onclick="toast('Opening Chrome Web Store...','info')"><i class="fas fa-download"></i> Install</button>
          </div>
          <div style="padding:16px;border:1px solid var(--border);border-radius:10px">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
              <i class="fas fa-code" style="font-size:24px;color:#007ACC"></i>
              <div>
                <div style="font-weight:600">VS Code Extension</div>
                <div style="font-size:11px;color:var(--text-dim)">Extension API</div>
              </div>
            </div>
            <button class="btn btn-outline btn-sm" style="width:100%;justify-content:center" onclick="toast('Opening VS Code Marketplace...','info')"><i class="fas fa-download"></i> Install</button>
          </div>
        </div>
        <div style="margin-top:12px;padding:12px;background:var(--surface-3);border-radius:8px;border:1px solid var(--border);font-size:12px;color:var(--text-dim)">
          <i class="fas fa-info-circle" style="color:var(--info);margin-right:6px"></i>
          Extension auth token: <code style="color:var(--primary-light)">ext_\${user.id}_••••••••</code>
          <span style="cursor:pointer;color:var(--primary-light);margin-left:8px" onclick="toast('Token copied!','success')"><i class="fas fa-copy"></i> Copy</span>
        </div>
      </div>
    </div>
  \`
}

// ---- MAIN RENDER ----
async function renderApp() {
  const container = document.getElementById('app')
  const user = await api.get('/me').then(r => r.data).catch(() => null)

  let content = ''
  try {
    switch (_view) {
      case 'dashboard': content = await renderDashboard(); break
      case 'workflows': content = await renderWorkflows(); break
      case 'builder': content = await renderBuilder(); break
      case 'runs': content = await renderRuns(); break
      case 'run-detail': content = await renderRunDetail(); break
      case 'integrations': content = await renderIntegrations(); break
      case 'templates': content = await renderTemplates(); break
      case 'settings': content = await renderSettings(); break
      default: content = await renderDashboard()
    }
  } catch (e) {
    console.error('Render error:', e)
    content = \`<div style="padding:40px;color:var(--danger)"><i class="fas fa-exclamation-triangle" style="margin-right:8px"></i>Failed to load page: \${e.message}</div>\`
  }

  container.innerHTML = renderSidebar(user) + \`<div class="main-content">\${content}</div>\`
}

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); navigate('builder'); renderApp() }
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (_view === 'builder') saveWorkflow() }
  if (e.key === 'Escape') {
    if (_view === 'builder' && selectedNode) { selectedNode = null; refreshCanvas() }
  }
})

// Auto-refresh running workflows
setInterval(() => {
  if (_view === 'runs' || _view === 'dashboard') renderApp()
}, 30000)

// Initial load
renderApp()
</script>
</body>
</html>`)
})

export default app
