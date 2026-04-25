// ================================================================
// FlowGraph — Production SPA v2.0
// All JS errors fixed, external file (no Tailwind CDN scanning)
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
  if (err.response && err.response.status === 401 && state.view !== 'login' && state.view !== 'register') {
    logout()
  }
  return Promise.reject(err)
})

// ---- Toast ----
function toast(msg, type, duration) {
  type = type || 'info'
  duration = duration || 3500
  const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle', warn: 'fa-triangle-exclamation' }
  const colors = { success: '#22c55e', error: '#ef4444', info: '#38bdf8', warn: '#f59e0b' }
  const el = document.createElement('div')
  el.className = 'toast ' + type
  el.innerHTML = '<i class="fas ' + (icons[type] || icons.info) + '" style="color:' + (colors[type] || colors.info) + '"></i><span>' + msg + '</span>'
  const container = document.getElementById('toast-container')
  if (container) container.appendChild(el)
  setTimeout(function() { el.style.animation = 'slideIn 0.25s reverse'; setTimeout(function() { el.remove() }, 250) }, duration)
}

// ---- Navigation ----
function navigate(view, sub, data) {
  sub = sub || null
  data = data || {}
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
  es.addEventListener('run:started', function(e) {
    const d = JSON.parse(e.data)
    toast('▶ Workflow started: ' + d.workflowName, 'info')
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('run:completed', function(e) {
    const d = JSON.parse(e.data)
    toast('✓ Run completed in ' + (d.duration/1000).toFixed(1) + 's', 'success')
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('run:failed', function(e) {
    const d = JSON.parse(e.data)
    toast('✗ Run failed: ' + d.error, 'error', 5000)
    if (state.view === 'runs' || state.view === 'dashboard') setTimeout(render, 500)
  })
  es.addEventListener('step:running', function() {
    if (state.view === 'run-detail') setTimeout(render, 200)
  })
  es.onerror = function() { setTimeout(initSSE, 5000) }
  state.eventSource = es
}

// ---- Auth ----
async function login(email, password) {
  try {
    const res = await api.post('/auth/login', { email: email, password: password })
    const data = res.data
    state.token = data.token
    state.user = data.user
    localStorage.setItem('fg_token', data.token)
    initSSE()
    navigate('dashboard')
    toast('Welcome back, ' + data.user.name + '!', 'success')
  } catch (err) {
    toast((err.response && err.response.data && err.response.data.error) || 'Login failed', 'error')
  }
}

async function register(email, name, password) {
  try {
    const res = await api.post('/auth/register', { email: email, name: name, password: password })
    const data = res.data
    state.token = data.token
    state.user = data.user
    localStorage.setItem('fg_token', data.token)
    initSSE()
    navigate('dashboard')
    toast('Welcome to FlowGraph, ' + data.user.name + '!', 'success')
  } catch (err) {
    toast((err.response && err.response.data && err.response.data.error) || 'Registration failed', 'error')
  }
}

function logout() {
  api.post('/auth/logout').catch(function() {})
  state.token = ''
  state.user = null
  localStorage.removeItem('fg_token')
  if (state.eventSource) { state.eventSource.close(); state.eventSource = null }
  navigate('login')
}

async function loadUser() {
  if (!state.token) return false
  try {
    const res = await api.get('/auth/me')
    state.user = res.data
    return true
  } catch (e) { return false }
}

// ================================================================
// RENDER FUNCTIONS
// ================================================================

function render() {
  const app = document.getElementById('app')
  if (!app) return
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
  app.innerHTML = '<div style="display:flex"><div class="sidebar">' + renderSidebar() + '</div><div class="main">' + renderTopbar() + '<div class="page" id="page-content"><div style="display:flex;align-items:center;justify-content:center;height:200px"><i class="fas fa-spinner spin" style="font-size:24px;color:var(--text-3)"></i></div></div></div></div>'
  // Load page content async
  renderPage().then(function(content) {
    const el = document.getElementById('page-content')
    if (el) el.outerHTML = content
    attachHandlers()
  }).catch(function(err) {
    const el = document.getElementById('page-content')
    if (el) el.innerHTML = '<div style="padding:40px;color:var(--danger)"><i class="fas fa-exclamation-triangle"></i> Error loading page: ' + err.message + '</div>'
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
  const navHtml = navItems.map(function(n) {
    return '<div class="nav-item ' + (state.view === n.id ? 'active' : '') + '" onclick="navigate(\'' + n.id + '\')">' +
      '<i class="fas ' + n.icon + ' nav-icon"></i>' +
      '<span>' + n.label + '</span>' +
      '</div>'
  }).join('')
  return '<div class="sidebar-logo">' +
    '<div class="logo-mark">FG</div>' +
    '<span class="logo-text">FlowGraph</span>' +
    '<span class="badge badge-primary" style="margin-left:auto;font-size:9px">' + (u && u.plan ? u.plan : '') + '</span>' +
    '</div>' +
    '<nav style="padding:8px 0;flex:1">' + navHtml + '</nav>' +
    '<div class="sidebar-footer">' +
    '<div class="user-info" onclick="navigate(\'settings\')">' +
    '<div class="avatar">' + (u && u.avatar ? u.avatar : '??') + '</div>' +
    '<div style="min-width:0">' +
    '<div style="font-size:12px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + (u && u.name ? u.name : '') + '</div>' +
    '<div style="font-size:11px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + (u && u.email ? u.email : '') + '</div>' +
    '</div>' +
    '<button class="btn btn-ghost btn-icon btn-sm" onclick="event.stopPropagation();logout()" data-tip="Logout" style="margin-left:auto;flex-shrink:0">' +
    '<i class="fas fa-sign-out-alt" style="font-size:12px;color:var(--text-3)"></i>' +
    '</button>' +
    '</div>' +
    '</div>'
}

function renderTopbar() {
  const titles = { dashboard: 'Dashboard', workflows: 'Workflows', runs: 'Run History', integrations: 'Integrations', templates: 'Templates', settings: 'Settings', 'run-detail': 'Run Details' }
  const actionsMap = {
    dashboard: '<button class="btn btn-primary btn-sm" onclick="navigate(\'builder\')"><i class="fas fa-plus"></i> New Workflow</button>',
    workflows: '<button class="btn btn-primary btn-sm" onclick="navigate(\'builder\')"><i class="fas fa-plus"></i> New Workflow</button>',
    templates: '<div class="search-wrap"><i class="fas fa-search"></i><input class="input search-input" id="template-search" placeholder="Search templates..." style="width:220px" oninput="filterTemplates(this.value)"/></div>',
    runs: '<div class="search-wrap"><i class="fas fa-search"></i><input class="input search-input" id="run-search" placeholder="Search runs..." style="width:220px" oninput="filterRunsBySearch(this.value)"/></div>',
    'run-detail': '<button class="btn btn-ghost btn-sm" onclick="navigate(\'runs\')"><i class="fas fa-arrow-left"></i> Back to Runs</button>',
  }
  return '<div class="topbar">' +
    '<h1 style="font-size:15px;font-weight:600;color:var(--text);margin:0">' + (titles[state.view] || state.view) + '</h1>' +
    '<div style="margin-left:auto;display:flex;align-items:center;gap:8px">' +
    (actionsMap[state.view] || '') +
    '<button class="btn btn-ghost btn-icon btn-sm" onclick="toggleCmdPalette()" data-tip="Command Palette (⌘K)"><i class="fas fa-magnifying-glass" style="color:var(--text-3)"></i></button>' +
    '<div style="position:relative">' +
    '<div id="live-indicator" style="display:flex;align-items:center;gap:5px;padding:4px 10px;border-radius:20px;background:rgba(34,197,94,0.1);font-size:11px;color:var(--success);border:1px solid rgba(34,197,94,0.2)">' +
    '<div class="status-dot" style="background:var(--success);width:6px;height:6px;animation:pulse 2s infinite"></div>Live' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>'
}

async function renderPage() {
  let html = ''
  const view = state.view
  if (view === 'dashboard') html = await renderDashboard()
  else if (view === 'workflows') html = await renderWorkflows()
  else if (view === 'runs') html = await renderRuns()
  else if (view === 'run-detail') html = await renderRunDetail()
  else if (view === 'integrations') html = await renderIntegrations()
  else if (view === 'templates') html = await renderTemplates()
  else if (view === 'settings') html = await renderSettings()
  else html = await renderDashboard()
  return '<div class="page fade-in" id="page-content">' + html + '</div>'
}

// ================================================================
// AUTH PAGES
// ================================================================
function renderLoginPage() {
  return '<div class="auth-page">' +
    '<div style="width:100%;max-width:420px;padding:20px">' +
    '<div style="text-align:center;margin-bottom:32px">' +
    '<div style="display:inline-flex;align-items:center;gap:10px;margin-bottom:12px">' +
    '<div style="width:36px;height:36px;background:var(--primary);border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:white">FG</div>' +
    '<span style="font-size:20px;font-weight:700;color:var(--text)">FlowGraph</span>' +
    '</div>' +
    '<div style="font-size:24px;font-weight:700;color:var(--text);margin-bottom:6px">Welcome back</div>' +
    '<div style="font-size:14px;color:var(--text-3)">Sign in to your automation workspace</div>' +
    '</div>' +
    '<div class="auth-card">' +
    '<div style="margin-bottom:16px"><div class="input-label">Email address</div><input id="login-email" class="input" type="email" placeholder="you@company.com" value="demo@flowgraph.io"/></div>' +
    '<div style="margin-bottom:20px"><div class="input-label">Password</div><input id="login-password" class="input" type="password" placeholder="••••••••" value="demo123"/></div>' +
    '<button id="login-btn" class="btn btn-primary" style="width:100%;justify-content:center;padding:11px" onclick="handleLogin()">' +
    '<i class="fas fa-sign-in-alt"></i> Sign In' +
    '</button>' +
    '<div style="text-align:center;margin-top:16px;font-size:13px;color:var(--text-3)">' +
    'Don\'t have an account? <a href="#" onclick="navigate(\'register\');return false" style="color:var(--primary-3);text-decoration:none">Sign up free</a>' +
    '</div>' +
    '<hr class="divider"/>' +
    '<div style="padding:10px;background:var(--bg-3);border-radius:7px;font-size:12px;color:var(--text-3)">' +
    '<i class="fas fa-circle-info" style="color:var(--info);margin-right:6px"></i>' +
    'Demo credentials pre-filled. Click <strong style="color:var(--text-2)">Sign In</strong> to try the platform.' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>'
}

function renderRegisterPage() {
  return '<div class="auth-page">' +
    '<div style="width:100%;max-width:420px;padding:20px">' +
    '<div style="text-align:center;margin-bottom:32px">' +
    '<div style="display:inline-flex;align-items:center;gap:10px;margin-bottom:12px">' +
    '<div style="width:36px;height:36px;background:var(--primary);border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:white">FG</div>' +
    '<span style="font-size:20px;font-weight:700;color:var(--text)">FlowGraph</span>' +
    '</div>' +
    '<div style="font-size:24px;font-weight:700;color:var(--text);margin-bottom:6px">Create account</div>' +
    '<div style="font-size:14px;color:var(--text-3)">Start automating in minutes — free forever</div>' +
    '</div>' +
    '<div class="auth-card">' +
    '<div style="margin-bottom:14px"><div class="input-label">Full name</div><input id="reg-name" class="input" type="text" placeholder="Alex Johnson"/></div>' +
    '<div style="margin-bottom:14px"><div class="input-label">Email address</div><input id="reg-email" class="input" type="email" placeholder="you@company.com"/></div>' +
    '<div style="margin-bottom:20px"><div class="input-label">Password <span style="color:var(--text-3)">(min. 6 characters)</span></div><input id="reg-password" class="input" type="password" placeholder="••••••••"/></div>' +
    '<button id="reg-btn" class="btn btn-primary" style="width:100%;justify-content:center;padding:11px" onclick="handleRegister()">' +
    '<i class="fas fa-rocket"></i> Create Account' +
    '</button>' +
    '<div style="text-align:center;margin-top:16px;font-size:13px;color:var(--text-3)">' +
    'Already have an account? <a href="#" onclick="navigate(\'login\');return false" style="color:var(--primary-3);text-decoration:none">Sign in</a>' +
    '</div>' +
    '<hr class="divider"/>' +
    '<div style="padding:10px;background:var(--bg-3);border-radius:7px;font-size:12px;color:var(--text-3)">' +
    '<i class="fas fa-shield-halved" style="color:var(--success);margin-right:6px"></i>' +
    'Free plan: 3 workflows, 50 runs/month. No credit card required.' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>'
}

function attachAuthHandlers() {
  const loginPw = document.getElementById('login-password')
  if (loginPw) loginPw.addEventListener('keydown', function(e) { if (e.key === 'Enter') handleLogin() })
  const regPw = document.getElementById('reg-password')
  if (regPw) regPw.addEventListener('keydown', function(e) { if (e.key === 'Enter') handleRegister() })
}

function handleLogin() {
  const emailEl = document.getElementById('login-email')
  const pwEl = document.getElementById('login-password')
  const email = emailEl ? emailEl.value.trim() : ''
  const password = pwEl ? pwEl.value : ''
  if (!email || !password) return toast('Please fill all fields', 'error')
  const btn = document.getElementById('login-btn')
  if (btn) { btn.innerHTML = '<i class="fas fa-spinner spin"></i> Signing in...'; btn.disabled = true }
  login(email, password).finally(function() {
    if (btn) { btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> Sign In'; btn.disabled = false }
  })
}

function handleRegister() {
  const nameEl = document.getElementById('reg-name')
  const emailEl = document.getElementById('reg-email')
  const pwEl = document.getElementById('reg-password')
  const name = nameEl ? nameEl.value.trim() : ''
  const email = emailEl ? emailEl.value.trim() : ''
  const password = pwEl ? pwEl.value : ''
  if (!name || !email || !password) return toast('Please fill all fields', 'error')
  const btn = document.getElementById('reg-btn')
  if (btn) { btn.innerHTML = '<i class="fas fa-spinner spin"></i> Creating...'; btn.disabled = true }
  register(email, name, password).finally(function() {
    if (btn) { btn.innerHTML = '<i class="fas fa-rocket"></i> Create Account'; btn.disabled = false }
  })
}

// ================================================================
// DASHBOARD
// ================================================================
let _dashData = null
async function renderDashboard() {
  const results = await Promise.all([
    api.get('/stats').catch(function() { return { data: {} } }),
    api.get('/runs').catch(function() { return { data: { runs: [] } } })
  ])
  const stats = results[0].data
  const recentRuns = (results[1].data.runs || []).slice(0, 6)
  _dashData = { stats: stats, recentRuns: recentRuns }

  const last7 = stats.last7Days || []
  const maxRuns = Math.max.apply(null, last7.map(function(d) { return d.runs }).concat([1]))

  const statCards = [
    { label: 'Total Runs', value: stats.totalRuns || 0, icon: 'fa-play', color: 'var(--primary)', change: '+12%', up: true },
    { label: 'Success Rate', value: (stats.successRate || 0) + '%', icon: 'fa-check-circle', color: 'var(--success)', change: '+2.1%', up: true },
    { label: 'Avg Duration', value: stats.avgDuration ? (stats.avgDuration/1000).toFixed(1) + 's' : '0s', icon: 'fa-clock', color: 'var(--info)', change: '-0.3s', up: true },
    { label: 'Active Flows', value: stats.activeWorkflows || 0, icon: 'fa-bolt', color: 'var(--warning)', change: 'Stable', up: true },
  ]

  const statHtml = statCards.map(function(s) {
    return '<div class="stat-card">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">' +
      '<div style="width:36px;height:36px;border-radius:9px;background:rgba(99,102,241,0.1);display:flex;align-items:center;justify-content:center">' +
      '<i class="fas ' + s.icon + '" style="color:' + s.color + ';font-size:14px"></i>' +
      '</div>' +
      '<span class="stat-change ' + (s.up ? 'stat-up' : 'stat-down') + '">' + s.change + '</span>' +
      '</div>' +
      '<div class="stat-value">' + s.value + '</div>' +
      '<div class="stat-label">' + s.label + '</div>' +
      '</div>'
  }).join('')

  const chartHtml = last7.map(function(d) {
    const sh = d.runs ? Math.max((d.success / maxRuns) * 80, 2) : 0
    const fh = d.failed ? Math.max((d.failed / maxRuns) * 80, 2) : 0
    return '<div class="chart-col">' +
      '<div style="display:flex;align-items:flex-end;gap:2px;height:80px">' +
      '<div class="chart-bar" style="background:var(--primary);opacity:0.9;height:' + sh + 'px" data-tip="' + d.success + ' success"></div>' +
      '<div class="chart-bar" style="background:var(--danger);opacity:0.8;height:' + fh + 'px" data-tip="' + d.failed + ' failed"></div>' +
      '</div>' +
      '<div style="font-size:10px;color:var(--text-3)">' + d.date + '</div>' +
      '</div>'
  }).join('')

  const topWfHtml = (stats.topWorkflows || []).map(function(w) {
    const rate = parseFloat(w.successRate)
    const barColor = rate > 90 ? 'var(--success)' : rate > 70 ? 'var(--warning)' : 'var(--danger)'
    return '<div>' +
      '<div style="display:flex;justify-content:space-between;margin-bottom:4px">' +
      '<span style="font-size:12px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px">' + w.name + '</span>' +
      '<span style="font-size:11px;color:var(--text-3)">' + w.successRate + '%</span>' +
      '</div>' +
      '<div class="progress"><div class="progress-fill" style="width:' + w.successRate + '%;background:' + barColor + '"></div></div>' +
      '<div style="font-size:10px;color:var(--text-3);margin-top:2px">' + w.runs + ' runs</div>' +
      '</div>'
  }).join('')

  const runsHtml = recentRuns.length === 0
    ? '<div class="empty-state"><i class="fas fa-history fa-2x"></i><div>No runs yet</div></div>'
    : recentRuns.map(function(r) {
        const statusBadge = r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' ? 'danger' : r.status === 'RUNNING' ? 'info' : 'gray'
        return '<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer" onclick="navigate(\'run-detail\',null,{runId:\'' + r.id + '\'})">' +
          '<div class="status-dot ' + r.status.toLowerCase() + '"></div>' +
          '<div style="flex:1;min-width:0">' +
          '<div style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + r.workflowName + '</div>' +
          '<div style="font-size:11px;color:var(--text-3)">' + dayjs(r.startedAt).fromNow() + ' · ' + r.trigger + '</div>' +
          '</div>' +
          '<span class="badge badge-' + statusBadge + '">' + r.status + '</span>' +
          (r.duration ? '<span style="font-size:11px;color:var(--text-3)">' + (r.duration/1000).toFixed(1) + 's</span>' : '') +
          '</div>'
      }).join('')

  return '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:24px">' + statHtml + '</div>' +
    '<div style="display:grid;grid-template-columns:1fr 340px;gap:16px;margin-bottom:16px">' +
    '<div class="card" style="padding:20px">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">' +
    '<div><div style="font-size:14px;font-weight:600">Run Activity</div><div style="font-size:12px;color:var(--text-3)">Last 7 days</div></div>' +
    '<div style="display:flex;gap:12px;font-size:11px">' +
    '<span style="display:flex;align-items:center;gap:4px;color:var(--text-3)"><span style="width:8px;height:8px;border-radius:2px;background:var(--primary);display:inline-block"></span>Success</span>' +
    '<span style="display:flex;align-items:center;gap:4px;color:var(--text-3)"><span style="width:8px;height:8px;border-radius:2px;background:var(--danger);display:inline-block"></span>Failed</span>' +
    '</div>' +
    '</div>' +
    '<div style="display:flex;align-items:flex-end;gap:8px;height:100px">' + chartHtml + '</div>' +
    '</div>' +
    '<div class="card" style="padding:20px">' +
    '<div style="font-size:14px;font-weight:600;margin-bottom:14px">Top Workflows</div>' +
    '<div style="display:flex;flex-direction:column;gap:10px">' + topWfHtml + '</div>' +
    '</div>' +
    '</div>' +
    '<div class="card" style="padding:20px">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">' +
    '<div style="font-size:14px;font-weight:600">Recent Runs</div>' +
    '<button class="btn btn-ghost btn-sm" onclick="navigate(\'runs\')">View all <i class="fas fa-arrow-right" style="font-size:10px"></i></button>' +
    '</div>' +
    runsHtml +
    '</div>'
}

// ================================================================
// WORKFLOWS LIST
// ================================================================
let _workflows = []
async function renderWorkflows() {
  const res = await api.get('/workflows')
  _workflows = (res.data && res.data.workflows) ? res.data.workflows : []
  const triggerIcons = { SCHEDULE: 'fa-clock', WEBHOOK: 'fa-link', MANUAL: 'fa-hand-pointer', EXTENSION_BROWSER: 'fa-chrome', EXTENSION_VSCODE: 'fa-code', API: 'fa-bolt' }

  const wfCards = _workflows.map(function(wf) {
    const isActive = wf.isActive
    const tIcon = triggerIcons[wf.triggerType] || 'fa-bolt'
    return '<div class="card card-hover" style="padding:20px" onclick="navigate(\'builder\',null,{workflowId:\'' + wf.id + '\'})">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:12px">' +
      '<div style="flex:1;min-width:0">' +
      '<div style="font-size:14px;font-weight:600;color:var(--text);margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + wf.name + '</div>' +
      '<div style="font-size:12px;color:var(--text-3);margin-bottom:8px">' + (wf.description || 'No description') + '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0;margin-left:10px">' +
      '<button class="btn btn-ghost btn-icon btn-xs" onclick="event.stopPropagation();runWorkflow(\'' + wf.id + '\',\'' + wf.name.replace(/'/g, "\\'") + '\')" data-tip="Run now"><i class="fas fa-play" style="font-size:11px;color:var(--success)"></i></button>' +
      '<button class="btn btn-ghost btn-icon btn-xs" onclick="event.stopPropagation();deleteWorkflow(\'' + wf.id + '\',\'' + wf.name.replace(/'/g, "\\'") + '\')" data-tip="Delete"><i class="fas fa-trash" style="font-size:11px;color:var(--danger)"></i></button>' +
      '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<span class="badge badge-' + (isActive ? 'success' : 'gray') + '">' + (isActive ? '● Active' : '○ Inactive') + '</span>' +
      '<span class="badge badge-gray"><i class="fas ' + tIcon + '" style="font-size:9px"></i> ' + wf.triggerType + '</span>' +
      '<span class="badge badge-gray">v' + wf.version + '</span>' +
      '</div>' +
      '<div style="display:flex;gap:16px;margin-top:12px;font-size:11px;color:var(--text-3)">' +
      '<span><i class="fas fa-play" style="margin-right:3px"></i>' + wf.runCount + ' runs</span>' +
      '<span><i class="fas fa-check" style="margin-right:3px;color:var(--success)"></i>' + wf.successCount + ' success</span>' +
      '<span style="margin-left:auto">' + (wf.lastRunAt ? dayjs(wf.lastRunAt).fromNow() : 'Never run') + '</span>' +
      '</div>' +
      '</div>'
  }).join('')

  return '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">' +
    wfCards +
    '<div class="card" style="padding:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:140px;cursor:pointer;border-style:dashed;border-color:var(--border-light);transition:all 0.2s" onclick="navigate(\'builder\')">' +
    '<div style="width:40px;height:40px;border-radius:50%;background:var(--surface-2);display:flex;align-items:center;justify-content:center"><i class="fas fa-plus" style="color:var(--text-3)"></i></div>' +
    '<div style="font-size:13px;color:var(--text-3)">New Workflow</div>' +
    '</div>' +
    '</div>'
}

async function runWorkflow(id, name) {
  try {
    toast('Starting ' + name + '...', 'info')
    const res = await api.post('/workflows/' + id + '/run')
    toast('Run ' + res.data.id + ' started!', 'success')
    if (state.view !== 'dashboard') navigate('runs')
  } catch (err) {
    toast('Failed to run: ' + ((err.response && err.response.data && err.response.data.error) || err.message), 'error')
  }
}

async function deleteWorkflow(id, name) {
  showConfirmModal('Delete "' + name + '"?', 'This action cannot be undone.', async function() {
    await api.delete('/workflows/' + id)
    toast('Workflow deleted', 'success')
    render()
  })
}

// ================================================================
// RUNS
// ================================================================
let _runs = []
async function renderRuns() {
  const res = await api.get('/runs')
  _runs = (res.data && res.data.runs) ? res.data.runs : []
  const statusIcon = { COMPLETED: 'fa-check-circle', FAILED: 'fa-times-circle', RUNNING: 'fa-spinner spin', PENDING: 'fa-clock', CANCELLED: 'fa-ban' }
  const statusColor = { COMPLETED: 'var(--success)', FAILED: 'var(--danger)', RUNNING: 'var(--info)', PENDING: 'var(--text-3)', CANCELLED: 'var(--text-3)' }

  const runRows = _runs.length === 0
    ? '<div class="empty-state"><i class="fas fa-history fa-2x"></i><div>No runs yet</div><button class="btn btn-primary" onclick="navigate(\'workflows\')">View Workflows</button></div>'
    : _runs.map(function(r) {
        const statusBadge = r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' ? 'danger' : r.status === 'RUNNING' ? 'info' : 'gray'
        return '<div class="table-row" style="display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--border);cursor:pointer;transition:background 0.1s" onmouseenter="this.style.background=\'var(--surface-2)\'" onmouseleave="this.style.background=\'\'" onclick="navigate(\'run-detail\',null,{runId:\'' + r.id + '\'})">' +
          '<i class="fas ' + (statusIcon[r.status] || 'fa-circle') + '" style="color:' + (statusColor[r.status] || 'var(--text-3)') + ';font-size:14px;width:16px;text-align:center"></i>' +
          '<div style="flex:1;min-width:0">' +
          '<div style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + r.workflowName + '</div>' +
          '<div style="font-size:11px;color:var(--text-3)">ID: ' + r.id + ' · ' + r.trigger + '</div>' +
          '</div>' +
          '<div style="text-align:right;flex-shrink:0">' +
          '<div style="font-size:12px;color:var(--text-2)">' + dayjs(r.startedAt).fromNow() + '</div>' +
          (r.duration ? '<div style="font-size:11px;color:var(--text-3)">' + (r.duration/1000).toFixed(1) + 's</div>' : '') +
          '</div>' +
          '<span class="badge badge-' + statusBadge + '" style="flex-shrink:0">' + r.status + '</span>' +
          (r.status === 'FAILED' ? '<button class="btn btn-ghost btn-xs" onclick="event.stopPropagation();retryRun(\'' + r.id + '\')" data-tip="Retry"><i class="fas fa-redo" style="font-size:11px"></i></button>' : '') +
          '</div>'
      }).join('')

  return '<div class="card" style="overflow:hidden">' +
    '<div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px">' +
    '<span style="font-size:13px;color:var(--text-3)">' + _runs.length + ' runs total</span>' +
    '<div style="display:flex;gap:6px;margin-left:auto">' +
    ['ALL','COMPLETED','FAILED','RUNNING'].map(function(s) {
      return '<button class="btn btn-ghost btn-xs" onclick="filterRuns(\'' + s + '\')">' + s + '</button>'
    }).join('') +
    '</div>' +
    '</div>' +
    '<div id="runs-list">' + runRows + '</div>' +
    '</div>'
}

async function retryRun(id) {
  try {
    await api.post('/runs/' + id + '/retry')
    toast('Run retried!', 'success')
    setTimeout(render, 500)
  } catch (err) { toast('Retry failed', 'error') }
}

function filterRuns(status) {
  const list = document.getElementById('runs-list')
  if (!list) return
  const rows = list.querySelectorAll('.table-row')
  rows.forEach(function(row) {
    const badge = row.querySelector('.badge')
    const rowStatus = badge ? badge.textContent.trim() : ''
    row.style.display = (status === 'ALL' || rowStatus === status) ? '' : 'none'
  })
}

function filterRunsBySearch(query) {
  const list = document.getElementById('runs-list')
  if (!list) return
  const rows = list.querySelectorAll('.table-row')
  rows.forEach(function(row) {
    const text = row.textContent.toLowerCase()
    row.style.display = text.includes(query.toLowerCase()) ? '' : 'none'
  })
}

// ================================================================
// RUN DETAIL
// ================================================================
async function renderRunDetail() {
  const runId = state.data.runId
  if (!runId) return '<div class="empty-state">No run selected</div>'
  let run = null
  try {
    const res = await api.get('/runs/' + runId)
    run = res.data
  } catch (e) {}
  if (!run) return '<div class="empty-state"><i class="fas fa-exclamation-triangle"></i><div>Run not found</div></div>'

  const stepColors = { COMPLETED: 'var(--success)', FAILED: 'var(--danger)', RUNNING: 'var(--info)', PENDING: 'var(--text-3)', SKIPPED: 'var(--text-3)' }
  const stepIcons = { COMPLETED: 'fa-check', FAILED: 'fa-times', RUNNING: 'fa-spinner spin', PENDING: 'fa-clock', SKIPPED: 'fa-forward' }
  const runBadge = run.status === 'COMPLETED' ? 'success' : run.status === 'FAILED' ? 'danger' : run.status === 'RUNNING' ? 'info' : 'gray'

  const metaItems = [
    ['Run ID', run.id],
    ['Trigger', run.trigger],
    ['Duration', run.duration ? (run.duration/1000).toFixed(1) + 's' : 'Running...'],
    ['Steps', run.steps.length + ' steps'],
  ]

  const metaHtml = metaItems.map(function(m) {
    return '<div><div style="color:var(--text-3);margin-bottom:2px">' + m[0] + '</div><div style="font-weight:500">' + m[1] + '</div></div>'
  }).join('')

  const stepsHtml = run.steps.map(function(step) {
    const sc = stepColors[step.status] || 'var(--text-3)'
    const si = stepIcons[step.status] || 'fa-circle'
    const logsHtml = step.logs && step.logs.length > 0
      ? '<div style="background:var(--bg-3);border-radius:6px;padding:8px 0;margin-bottom:6px;border:1px solid var(--border)">' +
        step.logs.map(function(l) {
          return '<div class="log-line log-' + l.level + '"><span style="color:var(--text-3);margin-right:8px">' + dayjs(l.timestamp).format('HH:mm:ss.SSS') + '</span>' + l.message + '</div>'
        }).join('') +
        '</div>'
      : ''
    return '<div class="timeline-item">' +
      '<div class="timeline-dot" style="background:' + sc + '22;color:' + sc + ';border:1.5px solid ' + sc + '">' +
      '<i class="fas ' + si + '" style="font-size:7px"></i>' +
      '</div>' +
      '<div style="flex:1;min-width:0">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">' +
      '<span style="font-size:13px;font-weight:500">' + step.nodeName + '</span>' +
      '<span style="font-size:11px;color:var(--text-3)">' + (step.duration ? (step.duration/1000).toFixed(2) + 's' : '') + '</span>' +
      '</div>' +
      (step.error ? '<div style="font-size:12px;color:var(--danger);background:rgba(239,68,68,0.08);padding:6px 10px;border-radius:6px;margin-bottom:6px;border:1px solid rgba(239,68,68,0.2)">' + step.error + '</div>' : '') +
      logsHtml +
      (step.output ? '<details style="font-size:11px"><summary style="cursor:pointer;color:var(--text-3);margin-bottom:4px">Output</summary><pre style="background:var(--bg-3);padding:8px;border-radius:6px;font-family:\'JetBrains Mono\',monospace;font-size:11px;overflow-x:auto;border:1px solid var(--border)">' + JSON.stringify(step.output, null, 2) + '</pre></details>' : '') +
      '</div>' +
      '</div>'
  }).join('')

  return '<div style="display:grid;grid-template-columns:1fr 320px;gap:16px">' +
    '<div>' +
    '<div class="card" style="padding:20px;margin-bottom:14px">' +
    '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">' +
    '<span class="badge badge-' + runBadge + '" style="font-size:12px">' + run.status + '</span>' +
    '<span style="font-size:14px;font-weight:600">' + run.workflowName + '</span>' +
    '<span style="margin-left:auto;font-size:12px;color:var(--text-3)">' + dayjs(run.startedAt).fromNow() + '</span>' +
    '</div>' +
    '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;font-size:12px">' + metaHtml + '</div>' +
    '</div>' +
    '<div class="card" style="padding:20px">' +
    '<div style="font-size:13px;font-weight:600;margin-bottom:16px">Execution Steps</div>' +
    '<div class="timeline">' + stepsHtml + '</div>' +
    '</div>' +
    '</div>' +
    '<div style="display:flex;flex-direction:column;gap:14px">' +
    '<div class="card" style="padding:16px">' +
    '<div style="font-size:13px;font-weight:600;margin-bottom:12px">Input</div>' +
    '<pre style="font-family:\'JetBrains Mono\',monospace;font-size:11px;color:var(--text-2);background:var(--bg-3);padding:10px;border-radius:6px;overflow-x:auto;border:1px solid var(--border)">' + JSON.stringify(run.input, null, 2) + '</pre>' +
    '</div>' +
    '<div class="card" style="padding:16px">' +
    '<div style="font-size:13px;font-weight:600;margin-bottom:12px">Output</div>' +
    '<pre style="font-family:\'JetBrains Mono\',monospace;font-size:11px;color:var(--text-2);background:var(--bg-3);padding:10px;border-radius:6px;overflow-x:auto;border:1px solid var(--border)">' + (run.output ? JSON.stringify(run.output, null, 2) : '(running...)') + '</pre>' +
    '</div>' +
    '<div class="card" style="padding:16px">' +
    '<div style="font-size:13px;font-weight:600;margin-bottom:12px">Actions</div>' +
    '<div style="display:flex;flex-direction:column;gap:8px">' +
    (run.status === 'FAILED' ? '<button class="btn btn-success" onclick="retryRun(\'' + run.id + '\')"><i class="fas fa-redo"></i> Retry Run</button>' : '') +
    '<button class="btn btn-ghost" onclick="navigate(\'builder\',null,{workflowId:\'' + run.workflowId + '\'})"><i class="fas fa-edit"></i> Edit Workflow</button>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>'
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
  const res = await api.get('/credentials')
  _credentials = (res.data && res.data.credentials) ? res.data.credentials : []

  const connectedIds = new Set(_credentials.filter(function(c) { return c.status === 'connected' }).map(function(c) { return c.service }))

  const connectedHtml = _credentials.length > 0
    ? '<div style="margin-bottom:24px">' +
      '<h3 style="font-size:13px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px">Connected</h3>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">' +
      _credentials.map(function(c) {
        const svc = SERVICES.find(function(s) { return s.id === c.service }) || { name: c.service, icon: 'fa-plug', color: '#666' }
        return '<div class="integration-card ' + (c.status === 'connected' ? 'connected' : '') + '">' +
          '<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">' +
          '<div style="width:36px;height:36px;border-radius:9px;background:#ffffff12;display:flex;align-items:center;justify-content:center">' +
          '<i class="fab ' + svc.icon + ' fa-fw" style="color:' + svc.color + ';font-size:16px"></i>' +
          '</div>' +
          '<div style="flex:1"><div style="font-size:13px;font-weight:600">' + c.displayName + '</div><div style="font-size:11px;color:var(--text-3)">' + c.scopes.join(', ') + '</div></div>' +
          '<span class="badge badge-' + (c.status === 'connected' ? 'success' : 'danger') + '">' + c.status + '</span>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-3);margin-bottom:12px">' +
          (c.expiresAt ? 'Expires: ' + dayjs(c.expiresAt).fromNow() : 'No expiry') +
          (c.lastUsed ? ' · Used ' + dayjs(c.lastUsed).fromNow() : '') +
          '</div>' +
          '<div style="display:flex;gap:8px">' +
          (c.status === 'expired' ? '<button class="btn btn-success btn-sm" onclick="reconnectService(\'' + c.service + '\',\'' + c.id + '\')"><i class="fas fa-rotate"></i> Reconnect</button>' : '') +
          '<button class="btn btn-danger btn-sm" onclick="disconnectService(\'' + c.id + '\',\'' + c.displayName + '\')"><i class="fas fa-unlink"></i> Disconnect</button>' +
          '</div>' +
          '</div>'
      }).join('') +
      '</div>' +
      '</div>'
    : ''

  const availableHtml = '<div>' +
    '<h3 style="font-size:13px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:12px">Available Integrations</h3>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px">' +
    SERVICES.filter(function(s) { return !connectedIds.has(s.id) }).map(function(s) {
      return '<div class="integration-card" style="cursor:pointer" onclick="connectService(\'' + s.id + '\')">' +
        '<div style="display:flex;align-items:center;gap:12px;margin-bottom:8px">' +
        '<div style="width:36px;height:36px;border-radius:9px;background:#ffffff10;display:flex;align-items:center;justify-content:center">' +
        '<i class="fab ' + s.icon + ' fa-fw" style="color:' + s.color + ';font-size:16px"></i>' +
        '</div>' +
        '<div><div style="font-size:13px;font-weight:600">' + s.name + '</div></div>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--text-3);margin-bottom:12px">' + s.desc + '</div>' +
        '<button class="btn btn-secondary btn-sm" style="width:100%;justify-content:center"><i class="fas fa-plus"></i> Connect</button>' +
        '</div>'
    }).join('') +
    '</div>' +
    '</div>'

  return connectedHtml + availableHtml
}

async function connectService(serviceId) {
  toast('Connecting ' + serviceId + '...', 'info')
  await api.post('/credentials/mock-connect', { service: serviceId })
  toast(serviceId + ' connected successfully!', 'success')
  render()
}

async function reconnectService(service, credId) {
  await api.delete('/credentials/' + credId).catch(function() {})
  await connectService(service)
}

async function disconnectService(id, name, silent) {
  if (!silent) {
    showConfirmModal('Disconnect "' + name + '"?', 'Workflows using this integration may fail.', async function() {
      await api.delete('/credentials/' + id)
      toast('Disconnected', 'info')
      render()
    })
    return
  }
  await api.delete('/credentials/' + id)
}

// ================================================================
// TEMPLATES
// ================================================================
let _allTemplates = []
async function renderTemplates() {
  const res = await api.get('/templates')
  _allTemplates = (res.data && res.data.templates) ? res.data.templates : []
  return renderTemplateGrid(_allTemplates)
}

function renderTemplateGrid(templates) {
  const catSet = {}
  templates.forEach(function(t) { catSet[t.category] = true })
  const categories = Object.keys(catSet)

  const catBtns = '<div style="margin-bottom:16px;display:flex;gap:8px;flex-wrap:wrap">' +
    '<button class="btn btn-secondary btn-sm" onclick="filterTemplates(\'\')">All</button>' +
    categories.map(function(c) { return '<button class="btn btn-ghost btn-sm" onclick="filterTemplates(\'' + c + '\')">' + c + '</button>' }).join('') +
    '</div>'

  const cards = templates.map(function(t) {
    const tagsHtml = t.tags.slice(0, 3).map(function(tag) { return '<span class="badge badge-gray">' + tag + '</span>' }).join('')
    return '<div class="template-card" onclick="useTemplate(\'' + t.id + '\',\'' + t.name.replace(/'/g, "\\'") + '\')">' +
      '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">' +
      '<div style="width:40px;height:40px;border-radius:10px;background:var(--primary-glow);display:flex;align-items:center;justify-content:center;font-size:20px">' + t.emoji + '</div>' +
      '<div style="flex:1;min-width:0">' +
      '<div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + t.name + '</div>' +
      '<div style="font-size:11px;color:var(--text-3)">' + t.category + ' · by ' + t.author + '</div>' +
      '</div>' +
      '<div style="text-align:right;flex-shrink:0">' +
      '<div style="font-size:12px;font-weight:600;color:var(--warning)">★ ' + t.rating + '</div>' +
      '<div style="font-size:10px;color:var(--text-3)">' + t.uses.toLocaleString() + ' uses</div>' +
      '</div>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.5">' + t.description + '</div>' +
      '<div style="font-size:11px;color:var(--text-3);margin-bottom:12px;font-family:\'JetBrains Mono\',monospace;background:var(--bg-3);padding:6px 10px;border-radius:5px">' + t.preview + '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      tagsHtml +
      '<button class="btn btn-primary btn-xs" style="margin-left:auto" onclick="event.stopPropagation();useTemplate(\'' + t.id + '\',\'' + t.name.replace(/'/g, "\\'") + '\')"><i class="fas fa-rocket"></i> Use Template</button>' +
      '</div>' +
      '</div>'
  }).join('')

  return catBtns + '<div id="template-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">' + cards + '</div>'
}

function filterTemplates(category) {
  const filtered = category
    ? _allTemplates.filter(function(t) {
        return t.category === category ||
          t.name.toLowerCase().includes(category.toLowerCase()) ||
          t.tags.some(function(tag) { return tag.toLowerCase().includes(category.toLowerCase()) })
      })
    : _allTemplates
  const grid = document.getElementById('template-grid')
  if (grid) {
    const cards = filtered.map(function(t) {
      const tagsHtml = t.tags.slice(0, 3).map(function(tag) { return '<span class="badge badge-gray">' + tag + '</span>' }).join('')
      return '<div class="template-card" onclick="useTemplate(\'' + t.id + '\',\'' + t.name.replace(/'/g, "\\'") + '\')">' +
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">' +
        '<div style="width:40px;height:40px;border-radius:10px;background:var(--primary-glow);display:flex;align-items:center;justify-content:center;font-size:20px">' + t.emoji + '</div>' +
        '<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">' + t.name + '</div><div style="font-size:11px;color:var(--text-3)">' + t.category + ' · by ' + t.author + '</div></div>' +
        '<div style="text-align:right;flex-shrink:0"><div style="font-size:12px;font-weight:600;color:var(--warning)">★ ' + t.rating + '</div><div style="font-size:10px;color:var(--text-3)">' + t.uses.toLocaleString() + ' uses</div></div>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.5">' + t.description + '</div>' +
        '<div style="font-size:11px;color:var(--text-3);margin-bottom:12px;font-family:\'JetBrains Mono\',monospace;background:var(--bg-3);padding:6px 10px;border-radius:5px">' + t.preview + '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + tagsHtml +
        '<button class="btn btn-primary btn-xs" style="margin-left:auto" onclick="event.stopPropagation();useTemplate(\'' + t.id + '\',\'' + t.name.replace(/'/g, "\\'") + '\')"><i class="fas fa-rocket"></i> Use</button>' +
        '</div></div>'
    }).join('')
    grid.innerHTML = cards
  }
}

async function useTemplate(id, name) {
  try {
    toast('Importing "' + name + '"...', 'info')
    const res = await api.post('/templates/' + id + '/use')
    const data = res.data
    toast(data.message || 'Template imported!', 'success')
    showConfirmModal('Template Imported!', '"' + name + '" workflow created. Open in Builder?',
      function() { navigate('builder', null, { workflowId: data.workflow.id }) },
      'Open Builder', 'Close')
  } catch (err) { toast('Import failed', 'error') }
}

// ================================================================
// SETTINGS
// ================================================================
async function renderSettings() {
  const u = state.user
  const extToken = u.extensionToken || ('ext_' + u.id + '_token')

  const extensionItems = [
    { name: 'Chrome Extension', icon: 'fa-chrome', iconClass: 'fab', color: '#4285F4', desc: 'Manifest V3 · Browser automation triggers', badge: 'v1.2.0' },
    { name: 'VS Code Extension', icon: 'fa-code', iconClass: 'fas', color: '#007ACC', desc: 'Extension API · IDE workflow triggers', badge: 'v0.9.1' },
    { name: 'Firefox Extension', icon: 'fa-firefox', iconClass: 'fab', color: '#FF7139', desc: 'Manifest V3 · Same as Chrome extension', badge: 'Beta' },
    { name: 'CLI Tool', icon: 'fa-terminal', iconClass: 'fas', color: '#22c55e', desc: 'npm install -g @flowgraph/cli', badge: 'v1.0.0' },
  ]

  const extHtml = extensionItems.map(function(e) {
    return '<div style="border:1px solid var(--border);border-radius:9px;padding:16px">' +
      '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">' +
      '<div style="width:36px;height:36px;border-radius:8px;background:#ffffff10;display:flex;align-items:center;justify-content:center">' +
      '<i class="' + e.iconClass + ' ' + e.icon + '" style="color:' + e.color + ';font-size:18px"></i>' +
      '</div>' +
      '<div><div style="font-size:13px;font-weight:600">' + e.name + '</div><span class="badge badge-gray" style="font-size:9px">' + e.badge + '</span></div>' +
      '</div>' +
      '<div style="font-size:11px;color:var(--text-3);margin-bottom:10px">' + e.desc + '</div>' +
      '<button class="btn btn-secondary btn-xs" style="width:100%;justify-content:center" onclick="downloadExtension(\'' + e.name + '\')"><i class="fas fa-download"></i> Download</button>' +
      '</div>'
  }).join('')

  const planDesc = u.plan === 'PRO' ? 'Unlimited workflows · 10,000 runs/mo' : u.plan === 'BUSINESS' ? 'SSO + Audit Logs · Unlimited everything' : '3 workflows · 50 runs/mo'
  const planPrice = u.plan === 'PRO' ? '$12' : u.plan === 'BUSINESS' ? '$49' : 'Free'

  const upgradeHtml = u.plan === 'FREE'
    ? '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
      [['Pro - $12/mo','Unlimited workflows','10k runs/mo','Priority queue','Custom webhooks'],['Business - $49/mo','Everything in Pro','SSO / SAML','Audit logs','Dedicated support']].map(function(plan) {
        const title = plan[0]
        const features = plan.slice(1)
        return '<div style="border:1px solid var(--border);border-radius:9px;padding:14px;cursor:pointer;transition:all 0.2s" onmouseenter="this.style.borderColor=\'var(--primary)\'" onmouseleave="this.style.borderColor=\'var(--border)\'" onclick="toast(\'Upgrade flow (production)\',\'info\')">' +
          '<div style="font-size:13px;font-weight:600;margin-bottom:10px">' + title + '</div>' +
          features.map(function(f) { return '<div style="font-size:12px;color:var(--text-2);margin-bottom:4px"><i class="fas fa-check" style="color:var(--success);margin-right:6px;font-size:10px"></i>' + f + '</div>' }).join('') +
          '<button class="btn btn-primary btn-sm" style="width:100%;justify-content:center;margin-top:10px">Upgrade</button>' +
          '</div>'
      }).join('') +
      '</div>'
    : ''

  return '<div style="max-width:680px">' +
    '<div class="card" style="padding:24px;margin-bottom:14px">' +
    '<h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Profile</h3>' +
    '<div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">' +
    '<div class="avatar avatar-xl" style="font-size:20px">' + u.avatar + '</div>' +
    '<div><div style="font-size:16px;font-weight:600">' + u.name + '</div><div style="font-size:13px;color:var(--text-3)">' + u.email + '</div><span class="badge badge-primary" style="margin-top:6px">' + u.plan + ' Plan</span></div>' +
    '</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
    '<div><div class="input-label">Full Name</div><input class="input" value="' + u.name + '" id="profile-name"/></div>' +
    '<div><div class="input-label">Email</div><input class="input" value="' + u.email + '" type="email" id="profile-email"/></div>' +
    '</div>' +
    '<div style="margin-top:12px"><div class="input-label">New Password <span style="color:var(--text-3)">(leave blank to keep current)</span></div><input class="input" type="password" placeholder="••••••••" id="profile-pw"/></div>' +
    '<button class="btn btn-primary btn-sm" style="margin-top:14px" onclick="toast(\'Profile saved!\',\'success\')"><i class="fas fa-check"></i> Save Changes</button>' +
    '</div>' +
    '<div class="card" style="padding:24px;margin-bottom:14px">' +
    '<h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Extension Tokens</h3>' +
    '<div style="background:var(--bg-3);border:1px solid var(--border);border-radius:8px;padding:14px">' +
    '<div style="font-size:12px;color:var(--text-3);margin-bottom:6px">Extension Auth Token (Chrome + VS Code)</div>' +
    '<div style="display:flex;align-items:center;gap:10px">' +
    '<code style="font-family:\'JetBrains Mono\',monospace;font-size:12px;color:var(--primary-3);flex:1">' + extToken + '</code>' +
    '<button class="btn btn-ghost btn-xs" onclick="copyToken()"><i class="fas fa-copy"></i> Copy</button>' +
    '</div>' +
    '</div>' +
    '<div style="margin-top:12px;font-size:12px;color:var(--text-3)"><i class="fas fa-info-circle" style="color:var(--info);margin-right:6px"></i>Use this token in the Chrome or VS Code extension to link to your account.</div>' +
    '</div>' +
    '<div class="card" style="padding:24px;margin-bottom:14px">' +
    '<h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Browser & IDE Extensions</h3>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' + extHtml + '</div>' +
    '</div>' +
    '<div class="card" style="padding:24px">' +
    '<h3 style="font-size:14px;font-weight:600;margin-bottom:16px">Subscription</h3>' +
    '<div style="display:flex;align-items:center;justify-content:space-between;padding:16px;background:var(--primary-glow);border:1px solid rgba(99,102,241,0.3);border-radius:9px;margin-bottom:14px">' +
    '<div><div style="font-size:16px;font-weight:700" class="gradient-text">' + u.plan + ' Plan</div><div style="font-size:12px;color:var(--text-2);margin-top:2px">' + planDesc + '</div></div>' +
    '<div style="text-align:right"><div style="font-size:20px;font-weight:700">' + planPrice + '<span style="font-size:12px;color:var(--text-3)">/mo</span></div><button class="btn btn-ghost btn-xs" onclick="toast(\'Billing portal (production)\',\'info\')">Manage</button></div>' +
    '</div>' +
    upgradeHtml +
    '</div>' +
    '</div>'
}

function copyToken() {
  const token = state.user && state.user.extensionToken ? state.user.extensionToken : ''
  navigator.clipboard.writeText(token).then(function() { toast('Token copied!', 'success') })
}

function downloadExtension(name) {
  toast('Preparing ' + name + ' download...', 'info')
  setTimeout(function() {
    const content = name.includes('VS Code') ? generateVSCodeExtension() : generateChromeExtension()
    const blob = new Blob([content], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name.includes('VS Code') ? 'flowgraph-vscode-extension.json' : name.includes('CLI') ? 'flowgraph-cli.sh' : 'flowgraph-chrome-manifest.json'
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast(name + ' downloaded!', 'success')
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
  const selectedNode = nodes.find(function(n) { return n.id === bs.selectedNodeId })
  return '<div style="display:flex;height:100vh;overflow:hidden;background:var(--bg)">' +
    '<div style="width:200px;background:var(--bg-2);border-right:1px solid var(--border);display:flex;flex-direction:column;flex-shrink:0;overflow:hidden">' +
    '<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">' +
    '<button class="btn btn-ghost btn-sm" onclick="navigate(\'workflows\')"><i class="fas fa-arrow-left" style="font-size:11px"></i> Back</button>' +
    '<button class="btn btn-primary btn-sm" onclick="saveBuilderWorkflow()"><i class="fas fa-save" style="font-size:11px"></i> Save</button>' +
    '</div>' +
    '<div style="padding:10px;flex:1;overflow-y:auto">' +
    '<div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:8px;padding:0 4px">Node Types</div>' +
    ['trigger','action','condition','transform','delay'].map(function(type) {
      const c = nodeColors[type] || nodeColors.action
      return '<div class="palette-item" draggable="true" ondragstart="onPaletteDragStart(event,\'' + type + '\')" onclick="addNodeToCanvas(\'' + type + '\')">' +
        '<div style="width:24px;height:24px;border-radius:6px;background:' + c.header + ';border:1px solid ' + c.border + ';display:flex;align-items:center;justify-content:center;flex-shrink:0">' +
        '<i class="fas ' + nodeTypeIcons[type] + '" style="font-size:10px;color:' + c.text + '"></i>' +
        '</div>' +
        '<span style="font-size:12px;text-transform:capitalize">' + type + '</span>' +
        '</div>'
    }).join('') +
    '<div style="border-top:1px solid var(--border);margin-top:10px;padding-top:10px">' +
    '<div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:6px;padding:0 4px">Actions</div>' +
    '<button class="btn btn-ghost btn-sm" style="width:100%;justify-content:flex-start" onclick="clearCanvas()"><i class="fas fa-trash" style="font-size:11px;width:16px"></i> Clear</button>' +
    (_canvasWf ? '<button class="btn btn-ghost btn-sm" style="width:100%;justify-content:flex-start" onclick="runWorkflow(\'' + _canvasWf.id + '\',\'' + _canvasWf.name.replace(/'/g, "\\'") + '\')"><i class="fas fa-play" style="font-size:11px;width:16px;color:var(--success)"></i> Run</button>' : '') +
    '</div>' +
    '<div style="border-top:1px solid var(--border);margin-top:10px;padding-top:10px">' +
    '<div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;padding:0 4px">Shortcuts</div>' +
    '<div style="font-size:11px;color:var(--text-3);padding:0 4px;display:flex;flex-direction:column;gap:2px">' +
    '<div><span class="kbd">⌘S</span> Save</div>' +
    '<div><span class="kbd">Del</span> Remove node</div>' +
    '<div><span class="kbd">Space</span> Run</div>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '<div id="canvas-wrap" class="canvas-wrap" style="flex:1;position:relative" ondragover="event.preventDefault()" ondrop="onCanvasDrop(event)" onmousedown="onCanvasMouseDown(event)" onmousemove="onCanvasMouseMove(event)" onmouseup="onCanvasMouseUp(event)">' +
    '<svg id="edges-svg" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1"></svg>' +
    '<div id="nodes-container" style="position:absolute;inset:0;z-index:2">' +
    nodes.map(function(n) { return renderBuilderNode(n) }).join('') +
    '</div>' +
    (nodes.length === 0 ? '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none"><div style="font-size:40px;margin-bottom:12px;opacity:0.3">⚡</div><div style="font-size:14px;color:var(--text-3);opacity:0.7">Drag nodes from the palette or click to add</div></div>' : '') +
    '</div>' +
    '<div class="panel" style="width:' + (selectedNode ? '280px' : '0px') + ';transition:width 0.2s;overflow:hidden;border-left:1px solid var(--border)">' +
    (selectedNode ? renderNodePanel(selectedNode) : '') +
    '</div>' +
    '</div>'
}

function renderBuilderNode(node) {
  const c = nodeColors[node.type] || nodeColors.action
  const d = node.data || {}
  const bs = state.builderState
  const isSelected = bs.selectedNodeId === node.id
  const px = (node.position.x + bs.pan.x) * bs.zoom
  const py = (node.position.y + bs.pan.y) * bs.zoom
  return '<div id="node-' + node.id + '" class="canvas-node node-' + node.type + (isSelected ? ' selected' : '') + '" style="left:' + px + 'px;top:' + py + 'px;transform:scale(' + bs.zoom + ');transform-origin:top left" onmousedown="onNodeMouseDown(event,\'' + node.id + '\')" onclick="selectNode(event,\'' + node.id + '\')">' +
    '<div class="node-header" style="background:' + c.header + ';color:' + c.text + ';border-bottom:1px solid ' + c.border + '20">' +
    '<i class="fas ' + (nodeTypeIcons[node.type] || 'fa-circle') + '" style="font-size:10px"></i>' +
    '<span style="font-size:12px">' + (d.label || node.type) + '</span>' +
    '<button style="margin-left:auto;background:none;border:none;cursor:pointer;color:' + c.text + ';opacity:0.6;padding:0;font-size:10px" onmousedown="event.stopPropagation()" onclick="event.stopPropagation();removeNode(\'' + node.id + '\')"><i class="fas fa-times"></i></button>' +
    '</div>' +
    '<div class="node-body"><div style="font-size:10px;color:var(--text-3)">' + (d.service ? d.service + ' · ' + (d.action || '') : d.subType || node.type) + '</div></div>' +
    '<div class="node-handle handle-left" onmousedown="startConnection(event,\'' + node.id + '\',\'input\')"></div>' +
    '<div class="node-handle handle-right" onmousedown="startConnection(event,\'' + node.id + '\',\'output\')"></div>' +
    '</div>'
}

function renderNodePanel(node) {
  const d = node.data || {}
  const typeOptions = ['cron','webhook','manual','extension_browser','extension_vscode'].map(function(t) {
    return '<option' + (d.subType === t ? ' selected' : '') + '>' + t + '</option>'
  }).join('')
  const serviceOptions = ['notion','slack','github','google','stripe','airtable','linear','http','sendgrid'].map(function(s) {
    return '<option' + (d.service === s ? ' selected' : '') + '>' + s + '</option>'
  }).join('')
  const condOpOptions = ['equals','not_equals','contains','gt','lt','exists'].map(function(o) {
    return '<option' + (d.operator === o ? ' selected' : '') + '>' + o + '</option>'
  }).join('')
  const transformOptions = ['template','map','filter','json_parse','aggregate','extract'].map(function(t) {
    return '<option' + (d.transformType === t ? ' selected' : '') + '>' + t + '</option>'
  }).join('')

  return '<div style="padding:16px">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">' +
    '<span style="font-size:13px;font-weight:600;text-transform:capitalize">' + node.type + ' Node</span>' +
    '<button class="btn btn-ghost btn-icon btn-xs" onclick="selectNode(null,null)"><i class="fas fa-times"></i></button>' +
    '</div>' +
    '<div style="margin-bottom:12px"><div class="input-label">Label</div><input class="input" value="' + (d.label || '') + '" onchange="updateNodeData(\'' + node.id + '\',\'label\',this.value)"/></div>' +
    (node.type === 'trigger' ? '<div style="margin-bottom:12px"><div class="input-label">Trigger Type</div><select class="input" onchange="updateNodeData(\'' + node.id + '\',\'subType\',this.value)">' + typeOptions + '</select></div>' +
      (d.subType === 'cron' ? '<div><div class="input-label">Cron Expression</div><input class="input monospace" value="' + (d.cron || '0 9 * * 1-5') + '" placeholder="0 9 * * 1-5" onchange="updateNodeData(\'' + node.id + '\',\'cron\',this.value)"/></div>' : '') +
      (d.subType === 'webhook' ? '<div><div class="input-label">Webhook URL</div><div style="background:var(--bg-3);border:1px solid var(--border);border-radius:6px;padding:8px;font-family:\'JetBrains Mono\',monospace;font-size:11px;color:var(--primary-3);word-break:break-all">https://flowgraph.io/wh/' + (state.user && state.user.id ? state.user.id : 'user') + '/wf-' + Date.now().toString(36) + '</div></div>' : '')
      : '') +
    (node.type === 'action' ? '<div style="margin-bottom:12px"><div class="input-label">Service</div><select class="input" onchange="updateNodeData(\'' + node.id + '\',\'service\',this.value)">' + serviceOptions + '</select></div>' +
      '<div><div class="input-label">Action</div><input class="input" value="' + (d.action || '') + '" placeholder="query_database, post_message..." onchange="updateNodeData(\'' + node.id + '\',\'action\',this.value)"/></div>'
      : '') +
    (node.type === 'condition' ? '<div style="margin-bottom:12px"><div class="input-label">Field</div><input class="input" value="' + (d.field || '') + '" placeholder="status, action..." onchange="updateNodeData(\'' + node.id + '\',\'field\',this.value)"/></div>' +
      '<div style="margin-bottom:12px"><div class="input-label">Operator</div><select class="input" onchange="updateNodeData(\'' + node.id + '\',\'operator\',this.value)">' + condOpOptions + '</select></div>' +
      '<div><div class="input-label">Value</div><input class="input" value="' + (d.value || '') + '" onchange="updateNodeData(\'' + node.id + '\',\'value\',this.value)"/></div>'
      : '') +
    (node.type === 'transform' ? '<div style="margin-bottom:12px"><div class="input-label">Transform Type</div><select class="input" onchange="updateNodeData(\'' + node.id + '\',\'transformType\',this.value)">' + transformOptions + '</select></div>' +
      (d.transformType === 'template' ? '<div><div class="input-label">Template</div><textarea class="input" rows="3" placeholder="{{title}} - {{status}}" onchange="updateNodeData(\'' + node.id + '\',\'template\',this.value)">' + (d.template || '') + '</textarea></div>' : '')
      : '') +
    (node.type === 'delay' ? '<div><div class="input-label">Delay (ms)</div><input class="input" type="number" value="' + (d.ms || 1000) + '" onchange="updateNodeData(\'' + node.id + '\',\'ms\',parseInt(this.value))"/></div>' : '') +
    '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">' +
    '<button class="btn btn-danger btn-sm" style="width:100%;justify-content:center" onclick="removeNode(\'' + node.id + '\')"><i class="fas fa-trash"></i> Remove Node</button>' +
    '</div>' +
    '</div>'
}

// ---- Canvas Interaction ----
function initCanvas() {
  const wfId = state.data.workflowId
  if (wfId && wfId !== state.builderState.currentWorkflowId) {
    state.builderState.currentWorkflowId = wfId
    api.get('/workflows/' + wfId).then(function(res) {
      const data = res.data
      _canvasWf = data
      state.builderState.nodes = data.graph.nodes || []
      state.builderState.edges = data.graph.edges || []
      refreshCanvas()
    }).catch(function() { toast('Could not load workflow', 'error') })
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
  container.innerHTML = bs.nodes.map(function(n) { return renderBuilderNode(n) }).join('')
  if (bs.nodes.length === 0) {
    const wrap = document.getElementById('canvas-wrap')
    const ghost = wrap && wrap.querySelector('.empty-ghost')
    if (!ghost && wrap) {
      const div = document.createElement('div')
      div.className = 'empty-ghost'
      div.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none'
      div.innerHTML = '<div style="font-size:40px;margin-bottom:12px;opacity:0.3">⚡</div><div style="font-size:14px;color:var(--text-3);opacity:0.7">Drag nodes from the palette or click to add</div>'
      wrap.appendChild(div)
    }
  } else {
    const wrap = document.getElementById('canvas-wrap')
    const ghost = wrap && wrap.querySelector('.empty-ghost')
    if (ghost) ghost.remove()
  }
  drawEdges()
}

function drawEdges() {
  const svg = document.getElementById('edges-svg')
  if (!svg) return
  const bs = state.builderState
  svg.innerHTML = bs.edges.map(function(e) {
    const srcEl = document.getElementById('node-' + e.source)
    const tgtEl = document.getElementById('node-' + e.target)
    if (!srcEl || !tgtEl) return ''
    const sw = srcEl.offsetWidth, sh = srcEl.offsetHeight
    const th = tgtEl.offsetHeight
    const x1 = parseFloat(srcEl.style.left) + sw, y1 = parseFloat(srcEl.style.top) + sh / 2
    const x2 = parseFloat(tgtEl.style.left), y2 = parseFloat(tgtEl.style.top) + th / 2
    const cx = (x1 + x2) / 2
    const path = 'M' + x1 + ',' + y1 + ' C' + cx + ',' + y1 + ' ' + cx + ',' + y2 + ' ' + x2 + ',' + y2
    return '<path d="' + path + '" fill="none" stroke="var(--primary)" stroke-width="1.5" opacity="0.7" stroke-dasharray="' + (e.condition ? '5,3' : 'none') + '"/>' +
      (e.label ? '<text x="' + (x1+x2)/2 + '" y="' + ((y1+y2)/2-5) + '" text-anchor="middle" font-size="10" fill="var(--text-3)">' + e.label + '</text>' : '')
  }).join('')
}

let _dragOffsetX = 0, _dragOffsetY = 0, _dragNodeId = null
let _isPanDragging = false, _panStart = { x: 0, y: 0 }

function onNodeMouseDown(event, nodeId) {
  event.stopPropagation()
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
    const node = state.builderState.nodes.find(function(n) { return n.id === _dragNodeId })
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

function onCanvasMouseUp() {
  if (_dragNodeId) {
    const el = document.getElementById('node-' + _dragNodeId)
    if (el) el.classList.remove('dragging')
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
    type: type,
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
  const panel = document.querySelector('.panel')
  if (panel) {
    const selectedNode = state.builderState.nodes.find(function(n) { return n.id === nodeId })
    panel.style.width = selectedNode ? '280px' : '0px'
    panel.innerHTML = selectedNode ? renderNodePanel(selectedNode) : ''
  }
  document.querySelectorAll('.canvas-node').forEach(function(el) { el.classList.remove('selected') })
  if (nodeId) {
    const nd = document.getElementById('node-' + nodeId)
    if (nd) nd.classList.add('selected')
  }
}

function removeNode(nodeId) {
  const bs = state.builderState
  bs.nodes = bs.nodes.filter(function(n) { return n.id !== nodeId })
  bs.edges = bs.edges.filter(function(e) { return e.source !== nodeId && e.target !== nodeId })
  if (bs.selectedNodeId === nodeId) bs.selectedNodeId = null
  refreshCanvas()
  selectNode(null, null)
}

function updateNodeData(nodeId, key, value) {
  const node = state.builderState.nodes.find(function(n) { return n.id === nodeId })
  if (node) {
    const updated = {}
    Object.assign(updated, node.data)
    updated[key] = value
    node.data = updated
  }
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
  const name = _canvasWf ? _canvasWf.name : prompt('Workflow name:', 'My Workflow')
  if (!name) return

  const graph = { nodes: bs.nodes, edges: bs.edges }
  try {
    if (bs.currentWorkflowId) {
      await api.put('/workflows/' + bs.currentWorkflowId, { name: name, graph: graph })
      toast('Workflow saved!', 'success')
    } else {
      const res = await api.post('/workflows', { name: name, triggerType: 'MANUAL', graph: graph })
      bs.currentWorkflowId = res.data.id
      _canvasWf = res.data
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
  const activeFile = files.find(function(f) { return f.id === ideState.activeFileId })
  const langIcons = { javascript: '🟨', typescript: '🔷', python: '🐍', sql: '🗄️', bash: '🖥️', json: '📋', html: '🌐', css: '🎨', markdown: '📝', plaintext: '📄' }

  const fileListHtml = files.map(function(f) {
    return '<div class="file-item ' + (f.id === ideState.activeFileId ? 'active' : '') + '" onclick="openFile(\'' + f.id + '\')">' +
      '<span style="font-size:13px">' + (langIcons[f.language] || '📄') + '</span>' +
      '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + f.name + '</span>' +
      '<button class="btn btn-ghost btn-icon btn-xs" style="opacity:0" onmouseenter="this.style.opacity=\'1\'" onmouseleave="this.style.opacity=\'0\'" onclick="event.stopPropagation();deleteFile(\'' + f.id + '\',\'' + f.name.replace(/'/g, "\\'") + '\')"><i class="fas fa-trash" style="font-size:9px;color:var(--danger)"></i></button>' +
      '</div>'
  }).join('') + (files.length === 0 ? '<div style="padding:20px 14px;font-size:12px;color:var(--text-3);text-align:center">No files yet.<br/><a onclick="createNewFile()" style="color:var(--primary-3);cursor:pointer">Create one</a></div>' : '')

  const tabsHtml = files.map(function(f) {
    const isActive = f.id === ideState.activeFileId
    return '<div style="display:flex;align-items:center;gap:6px;padding:0 14px;height:36px;cursor:pointer;border-right:1px solid var(--border);font-size:12px;white-space:nowrap;transition:background 0.1s;' + (isActive ? 'background:var(--bg);color:var(--text);border-bottom:2px solid var(--primary);' : 'color:var(--text-3)') + '" onclick="openFile(\'' + f.id + '\')">' +
      (langIcons[f.language] || '📄') + ' ' + f.name +
      '<span onclick="event.stopPropagation();closeFile(\'' + f.id + '\')" style="opacity:0.5;cursor:pointer;font-size:11px;margin-left:4px" onmouseenter="this.style.opacity=\'1\'" onmouseleave="this.style.opacity=\'0.5\'">✕</span>' +
      '</div>'
  }).join('')

  const langOptions = ['javascript','typescript','python','sql','bash','json','html','css','markdown'].map(function(l) {
    return '<option value="' + l + '"' + (activeFile && activeFile.language === l ? ' selected' : '') + '>' + (langIcons[l] || '📄') + ' ' + l + '</option>'
  }).join('')

  const terminalHtml = (ideState.terminal || []).map(function(line) {
    return '<div class="log-line log-' + line.type + '">' + line.text + '</div>'
  }).join('') + ((!ideState.terminal || ideState.terminal.length === 0) ? '<div style="color:var(--text-3);font-size:12px">$ FlowGraph IDE Terminal — ready</div>' : '')

  return '<div style="display:flex;height:100vh;overflow:hidden;background:var(--bg);flex-direction:column">' +
    '<div style="height:40px;background:var(--bg-2);border-bottom:1px solid var(--border);display:flex;align-items:center;padding:0 12px;gap:8px;flex-shrink:0">' +
    '<button class="btn btn-ghost btn-sm" onclick="navigate(\'dashboard\')"><i class="fas fa-arrow-left" style="font-size:11px"></i></button>' +
    '<div style="display:flex;align-items:center;gap:6px"><i class="fas fa-terminal" style="color:var(--primary);font-size:12px"></i><span style="font-size:13px;font-weight:600">FlowGraph IDE</span></div>' +
    '<div style="margin-left:auto;display:flex;gap:6px;align-items:center">' +
    '<select id="ide-lang-select" class="input" style="width:130px;padding:4px 8px;font-size:12px" onchange="changeLanguage(this.value)">' + langOptions + '</select>' +
    '<button class="btn btn-success btn-sm" onclick="runActiveFile()" id="run-btn"><i class="fas fa-play"></i> Run</button>' +
    '<button class="btn btn-secondary btn-sm" onclick="saveActiveFile()"><i class="fas fa-save"></i> Save</button>' +
    '<button class="btn btn-ghost btn-sm" onclick="showGitHubPushModal()"><i class="fab fa-github"></i> Push</button>' +
    '<button class="btn btn-primary btn-sm" onclick="createNewFile()"><i class="fas fa-plus"></i> New File</button>' +
    '</div>' +
    '</div>' +
    '<div style="flex:1;display:flex;overflow:hidden">' +
    '<div class="ide-sidebar">' +
    '<div style="padding:10px 14px;font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">EXPLORER <button class="btn btn-ghost btn-icon btn-xs" onclick="createNewFile()"><i class="fas fa-plus" style="font-size:10px"></i></button></div>' +
    '<div id="file-list" style="flex:1;overflow-y:auto;padding:6px 0">' + fileListHtml + '</div>' +
    '<div style="border-top:1px solid var(--border);padding:10px">' +
    '<div style="font-size:10px;font-weight:600;color:var(--text-3);text-transform:uppercase;letter-spacing:0.6px;margin-bottom:8px">GitHub</div>' +
    '<button class="btn btn-secondary btn-xs" style="width:100%;justify-content:center;margin-bottom:6px" onclick="showGitHubPushModal()"><i class="fab fa-github"></i> Push to GitHub</button>' +
    '<button class="btn btn-ghost btn-xs" style="width:100%;justify-content:center" onclick="loadGitHubRepos()"><i class="fas fa-code-branch"></i> View Repos</button>' +
    '</div>' +
    '</div>' +
    '<div class="ide-editor">' +
    '<div style="display:flex;background:var(--bg-2);border-bottom:1px solid var(--border);overflow-x:auto;flex-shrink:0;height:36px">' + tabsHtml + '</div>' +
    '<div id="monaco-editor" style="flex:1;min-height:0"></div>' +
    '<div class="ide-terminal" id="ide-terminal">' +
    '<div style="padding:8px 12px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text-3);display:flex;align-items:center;gap:8px"><i class="fas fa-terminal"></i> TERMINAL<button class="btn btn-ghost btn-xs" style="margin-left:auto" onclick="clearTerminal()"><i class="fas fa-trash-can" style="font-size:10px"></i></button></div>' +
    '<div id="terminal-output" style="padding:8px 12px">' + terminalHtml + '</div>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>'
}

let monacoEditor = null

function initIDE() {
  api.get('/files').then(function(res) {
    const data = res.data
    state.ideState.files = data.files || []
    if (!state.ideState.activeFileId && data.files.length > 0) {
      state.ideState.activeFileId = data.files[0].id
    }
    updateFileList()
    if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
  })

  require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs' } })
  require(['vs/editor/editor.main'], function(monaco) {
    window.monacoLib = monaco
    const container = document.getElementById('monaco-editor')
    if (!container) return
    monacoEditor = monaco.editor.create(container, {
      value: '// Welcome to FlowGraph IDE\n// Select a file from the explorer or create a new one',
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
    if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
    monacoEditor.onDidChangeModelContent(function() {
      clearTimeout(window._autoSaveTimer)
      window._autoSaveTimer = setTimeout(saveActiveFile, 2000)
    })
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
  list.innerHTML = files.map(function(f) {
    return '<div class="file-item ' + (f.id === ideState.activeFileId ? 'active' : '') + '" onclick="openFile(\'' + f.id + '\')">' +
      '<span>' + (langIcons[f.language] || '📄') + '</span>' +
      '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + f.name + '</span>' +
      '</div>'
  }).join('') || '<div style="padding:20px 14px;font-size:12px;color:var(--text-3);text-align:center">No files</div>'
}

function openFile(fileId) {
  const f = state.ideState.files.find(function(fi) { return fi.id === fileId })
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
  const idx = files.findIndex(function(f) { return f.id === fileId })
  if (idx === -1) return
  files.splice(idx, 1)
  if (state.ideState.activeFileId === fileId) {
    state.ideState.activeFileId = (files[idx] && files[idx].id) || (files[idx - 1] && files[idx - 1].id) || null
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
    await api.put('/files/' + fileId, { content: content })
    const f = state.ideState.files.find(function(fi) { return fi.id === fileId })
    if (f) f.content = content
  } catch (e) {}
}

async function runActiveFile() {
  const fileId = state.ideState.activeFileId
  const f = state.ideState.files.find(function(fi) { return fi.id === fileId })
  if (!f) return toast('No file selected', 'error')
  const btn = document.getElementById('run-btn')
  if (btn) { btn.innerHTML = '<i class="fas fa-spinner spin"></i> Running...'; btn.disabled = true }
  addTerminalLine('$ Running ' + f.name + ' (' + f.language + ')...', 'info')
  const content = monacoEditor ? monacoEditor.getValue() : f.content
  try {
    const res = await api.post('/files/' + fileId + '/run', { code: content })
    const data = res.data
    if (data.output) data.output.split('\n').forEach(function(line) { addTerminalLine(line, 'success') })
    if (data.error) addTerminalLine('ERROR: ' + data.error, 'error')
    addTerminalLine('Exit code: ' + data.exitCode + ' · Duration: ' + data.duration + 'ms', 'info')
  } catch (err) {
    addTerminalLine('Run failed: ' + err.message, 'error')
  }
  if (btn) { btn.innerHTML = '<i class="fas fa-play"></i> Run'; btn.disabled = false }
}

function addTerminalLine(text, type) {
  type = type || 'info'
  state.ideState.terminal = state.ideState.terminal || []
  state.ideState.terminal.push({ text: text, type: type })
  const out = document.getElementById('terminal-output')
  if (out) {
    const div = document.createElement('div')
    div.className = 'log-line log-' + type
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
    const res = await api.post('/files', { name: name, language: lang, content: getFileTemplate(lang, name) })
    const data = res.data
    state.ideState.files.push(data)
    state.ideState.activeFileId = data.id
    updateFileList()
    openFile(data.id)
    toast('Created ' + name, 'success')
  } catch (err) { toast('Failed to create file', 'error') }
}

async function deleteFile(id, name) {
  showConfirmModal('Delete "' + name + '"?', 'This cannot be undone.', async function() {
    await api.delete('/files/' + id)
    state.ideState.files = state.ideState.files.filter(function(f) { return f.id !== id })
    if (state.ideState.activeFileId === id) {
      state.ideState.activeFileId = (state.ideState.files[0] && state.ideState.files[0].id) || null
      if (state.ideState.activeFileId) openFile(state.ideState.activeFileId)
    }
    updateFileList()
    toast('File deleted', 'info')
  })
}

function changeLanguage(lang) {
  const fileId = state.ideState.activeFileId
  const f = state.ideState.files.find(function(fi) { return fi.id === fileId })
  if (!f) return
  f.language = lang
  api.put('/files/' + fileId, { language: lang }).catch(function() {})
  if (monacoEditor && window.monacoLib) {
    const langMap = { javascript: 'javascript', typescript: 'typescript', python: 'python', sql: 'sql', bash: 'shell', json: 'json', html: 'html', css: 'css', markdown: 'markdown' }
    window.monacoLib.editor.setModelLanguage(monacoEditor.getModel(), langMap[lang] || 'plaintext')
  }
}

function detectLanguage(filename) {
  const ext = (filename.split('.').pop() || '').toLowerCase()
  const map = { js: 'javascript', ts: 'typescript', py: 'python', sql: 'sql', sh: 'bash', json: 'json', html: 'html', css: 'css', md: 'markdown' }
  return map[ext] || 'plaintext'
}

function getFileTemplate(lang, name) {
  const templates = {
    javascript: '// ' + name + '\nconsole.log(\'Hello from FlowGraph IDE!\');\n',
    typescript: '// ' + name + '\nconst message: string = \'Hello from FlowGraph IDE!\';\nconsole.log(message);\n',
    python: '# ' + name + '\nprint(\'Hello from FlowGraph IDE!\')\n',
    sql: '-- ' + name + '\nSELECT \'Hello from FlowGraph IDE!\';\n',
    bash: '#!/bin/bash\n# ' + name + '\necho "Hello from FlowGraph IDE!"\n',
    json: '{\n  "name": "' + name + '",\n  "description": "FlowGraph workflow data"\n}\n',
    html: '<!DOCTYPE html>\n<html>\n<head><title>' + name + '</title></head>\n<body>\n  <h1>Hello from FlowGraph!</h1>\n</body>\n</html>\n',
  }
  return templates[lang] || '# ' + name + '\n'
}

// GitHub Push Modal
async function showGitHubPushModal() {
  let repos = []
  try {
    const res = await api.get('/github/repos')
    repos = res.data.repos || []
  } catch (e) {}

  const files = state.ideState.files
  const repoOptions = repos.map(function(r) {
    return '<option value="' + r.fullName + '">' + r.fullName + ' (' + (r.language || 'Unknown') + ')</option>'
  }).join('') + '<option value="new">+ Create new repository</option>'

  const fileChecks = files.map(function(f) {
    return '<div style="display:flex;align-items:center;gap:8px;padding:3px 4px"><input type="checkbox" id="gh-file-' + f.id + '" checked/><label for="gh-file-' + f.id + '" style="font-size:12px;cursor:pointer">' + f.name + '</label></div>'
  }).join('')

  showModal('<div style="font-size:16px;font-weight:700;margin-bottom:16px;display:flex;align-items:center;gap:10px"><i class="fab fa-github"></i> Push to GitHub</div>' +
    '<div style="margin-bottom:12px"><div class="input-label">Repository</div><select class="input" id="gh-repo">' + repoOptions + '</select></div>' +
    '<div style="margin-bottom:12px"><div class="input-label">Branch</div><input class="input" id="gh-branch" value="main" placeholder="main"/></div>' +
    '<div style="margin-bottom:16px"><div class="input-label">Commit message</div><input class="input" id="gh-message" value="feat: update FlowGraph workflows" placeholder="Commit message..."/></div>' +
    '<div style="margin-bottom:16px"><div class="input-label">Files to push (' + files.length + ' total)</div><div style="background:var(--bg-3);border:1px solid var(--border);border-radius:7px;padding:8px;max-height:120px;overflow-y:auto">' + fileChecks + '</div></div>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-ghost" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="executePush()"><i class="fab fa-github"></i> Push</button></div>')
}

async function executePush() {
  const repoEl = document.getElementById('gh-repo')
  const branchEl = document.getElementById('gh-branch')
  const msgEl = document.getElementById('gh-message')
  const repo = repoEl ? repoEl.value : ''
  const branch = (branchEl ? branchEl.value : '') || 'main'
  const message = (msgEl ? msgEl.value : '') || 'Update'
  if (!repo) return toast('Select a repository', 'error')

  const pushedFiles = state.ideState.files.filter(function(f) {
    const cb = document.getElementById('gh-file-' + f.id)
    return cb && cb.checked
  })
  closeModal()
  toast('Pushing to GitHub...', 'info')
  try {
    const res = await api.post('/github/push', { repo: repo, branch: branch, message: message, files: pushedFiles.map(function(f) { return f.name }) })
    toast('Pushed ' + res.data.commit.files + ' files · ' + res.data.commit.sha.slice(0, 7), 'success', 5000)
  } catch (err) { toast('Push failed: ' + err.message, 'error') }
}

async function loadGitHubRepos() {
  try {
    const res = await api.get('/github/repos')
    const repoRows = res.data.repos.map(function(r) {
      return '<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border)">' +
        '<i class="fas fa-' + (r.private ? 'lock' : 'code-branch') + '" style="color:var(--text-3)"></i>' +
        '<div style="flex:1"><div style="font-size:13px;font-weight:600">' + r.name + '</div><div style="font-size:11px;color:var(--text-3)">' + r.fullName + ' · ' + (r.language || 'Unknown') + ' · ★ ' + r.stars + '</div></div>' +
        '<span class="badge badge-' + (r.private ? 'gray' : 'success') + '" style="font-size:10px">' + (r.private ? 'Private' : 'Public') + '</span>' +
        '</div>'
    }).join('')
    showModal('<div style="font-size:16px;font-weight:700;margin-bottom:16px"><i class="fab fa-github"></i> Your Repositories</div>' + repoRows + '<div style="margin-top:14px;display:flex;justify-content:flex-end"><button class="btn btn-ghost" onclick="closeModal()">Close</button></div>')
  } catch (e) { toast('Could not load repos. Connect GitHub in Integrations.', 'error') }
}

// ================================================================
// MODALS & UTILITIES  — fixed: closeModal always defined globally
// ================================================================
function showModal(html) {
  const container = document.getElementById('modal-container')
  if (!container) return
  container.innerHTML = '<div class="modal-overlay" id="modal-overlay"><div class="modal">' + html + '</div></div>'
  // Close on overlay click (not on modal content)
  const overlay = document.getElementById('modal-overlay')
  if (overlay) {
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) closeModal()
    })
  }
}

function closeModal() {
  const container = document.getElementById('modal-container')
  if (container) container.innerHTML = ''
}

// Expose closeModal globally to ensure inline onclick works
window.closeModal = closeModal

function showConfirmModal(title, body, onConfirm, confirmText, cancelText) {
  confirmText = confirmText || 'Confirm'
  cancelText = cancelText || 'Cancel'
  window._pendingConfirm = onConfirm
  showModal('<div style="font-size:16px;font-weight:700;margin-bottom:10px">' + title + '</div>' +
    '<div style="font-size:13px;color:var(--text-2);margin-bottom:20px">' + body + '</div>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end">' +
    '<button class="btn btn-ghost" onclick="closeModal()">' + cancelText + '</button>' +
    '<button class="btn btn-primary" onclick="closeModal();if(window._pendingConfirm)window._pendingConfirm()">' + confirmText + '</button>' +
    '</div>')
}

// Command Palette
function toggleCmdPalette() {
  const existing = document.getElementById('cmd-palette')
  if (existing) { existing.remove(); return }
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
  el.innerHTML = '<input class="cmd-input" placeholder="Type a command..." autofocus oninput="filterCmdPalette(this.value)" onkeydown="cmdPaletteKey(event)"/>' +
    '<div id="cmd-list">' +
    cmds.map(function(c, i) {
      return '<div class="cmd-item ' + (i === 0 ? 'focused' : '') + '" onclick="execCmd(\'' + c.action.replace(/'/g, "\\'") + '\');document.getElementById(\'cmd-palette\')&&document.getElementById(\'cmd-palette\').remove()"><i class="fas ' + c.icon + '" style="color:var(--text-3);width:16px"></i>' + c.label + '</div>'
    }).join('') +
    '</div>'
  document.body.appendChild(el)
  const inp = el.querySelector('input')
  if (inp) inp.focus()
  document.addEventListener('keydown', closeCmdPaletteOnEsc)
}

function closeCmdPaletteOnEsc(e) {
  if (e.key === 'Escape') {
    const p = document.getElementById('cmd-palette')
    if (p) p.remove()
    document.removeEventListener('keydown', closeCmdPaletteOnEsc)
  }
}

function execCmd(action) {
  try { eval(action) } catch(e) { console.error('Command error:', e) }
}

function filterCmdPalette(query) {
  const items = document.querySelectorAll('.cmd-item')
  items.forEach(function(item) {
    item.style.display = item.textContent.toLowerCase().includes(query.toLowerCase()) ? '' : 'none'
  })
}

function cmdPaletteKey(event) {
  if (event.key === 'Escape') { const p = document.getElementById('cmd-palette'); if (p) p.remove(); return }
  const items = Array.from(document.querySelectorAll('.cmd-item')).filter(function(el) { return el.style.display !== 'none' })
  const focused = document.querySelector('.cmd-item.focused')
  const idx = items.indexOf(focused)
  if (event.key === 'ArrowDown') { event.preventDefault(); if (items[idx + 1]) items[idx + 1].classList.add('focused'); if (focused) focused.classList.remove('focused') }
  if (event.key === 'ArrowUp') { event.preventDefault(); if (items[idx - 1]) items[idx - 1].classList.add('focused'); if (focused) focused.classList.remove('focused') }
  if (event.key === 'Enter' && focused) { focused.click() }
}

// ================================================================
// ATTACH HANDLERS
// ================================================================
function attachHandlers() {
  // All handlers are inline - nothing extra needed
}

// ================================================================
// KEYBOARD SHORTCUTS (global)
// ================================================================
document.addEventListener('keydown', function(e) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); toggleCmdPalette() }
  if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); navigate('builder') }
  if ((e.metaKey || e.ctrlKey) && e.key === 's' && state.view === 'builder') { e.preventDefault(); saveBuilderWorkflow() }
  if (e.key === 'Escape' && state.view === 'builder') { state.builderState.selectedNodeId = null; selectNode(null, null) }
})

// ================================================================
// AUTO-REFRESH (every 30s for dashboard/runs)
// ================================================================
setInterval(function() {
  if (state.token && state.user && (state.view === 'dashboard' || state.view === 'runs')) {
    api.get('/stats').catch(function() {})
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

// Wait for DOM to be ready before init
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init)
} else {
  init()
}
