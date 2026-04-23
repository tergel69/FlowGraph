// FlowGraph Frontend App - Full Production SPA
'use strict';

// ============================================================
// STATE MANAGEMENT
// ============================================================
const _state = {
  token: localStorage.getItem('fg_token') || null,
  user: null,
  workspace: null,
  view: 'login',
  params: {},
  workflows: [],
  runs: [],
  stats: null,
  credentials: [],
  templates: [],
  codeProjects: [],
  currentProject: null,
  activeFile: null,
  editorContent: {},
  notifications: [],
  sseConnected: false,
  runningCount: 0,
  theme: 'dark',
};

let _listeners = [];
function getState() { return _state; }
function setState(partial) {
  Object.assign(_state, partial);
  _listeners.forEach(fn => fn(_state));
}
function subscribe(fn) {
  _listeners.push(fn);
  return () => { _listeners = _listeners.filter(l => l !== fn); };
}

// ============================================================
// API CLIENT
// ============================================================
const api = {
  base: '',
  async request(method, path, body, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (_state.token) headers['Authorization'] = `Bearer ${_state.token}`;
    const res = await fetch(this.base + path, {
      method, headers,
      body: body ? JSON.stringify(body) : undefined,
      ...opts,
    });
    if (res.status === 401) {
      setState({ token: null, user: null, view: 'login' });
      localStorage.removeItem('fg_token');
      renderApp();
      throw new Error('Session expired');
    }
    return res;
  },
  get(path) { return this.request('GET', path); },
  post(path, body) { return this.request('POST', path, body); },
  put(path, body) { return this.request('PUT', path, body); },
  delete(path) { return this.request('DELETE', path); },
  async json(method, path, body) {
    const res = await this.request(method, path, body);
    return res.json();
  },
};

// ============================================================
// REAL-TIME SSE
// ============================================================
let sseSource = null;
function connectSSE() {
  if (sseSource || !_state.token) return;
  try {
    sseSource = new EventSource(`/api/runs/stream`);
    sseSource.onopen = () => {
      setState({ sseConnected: true });
      updateSSEIndicator(true);
    };
    sseSource.addEventListener('run:started', (e) => {
      const data = JSON.parse(e.data);
      setState({ runningCount: _state.runningCount + 1 });
      showNotification(`▶ Run started: ${data.workflowName}`, 'info');
      refreshRunsIfVisible();
    });
    sseSource.addEventListener('run:completed', (e) => {
      const data = JSON.parse(e.data);
      setState({ runningCount: Math.max(0, _state.runningCount - 1) });
      showNotification(
        data.status === 'COMPLETED' ? `✓ Completed: ${data.workflowName || 'Workflow'}` : `✗ Failed: ${data.workflowName || 'Workflow'}`,
        data.status === 'COMPLETED' ? 'success' : 'error'
      );
      refreshRunsIfVisible();
      refreshStats();
    });
    sseSource.addEventListener('stats:update', (e) => {
      const data = JSON.parse(e.data);
      updateLiveStats(data);
    });
    sseSource.onerror = () => {
      setState({ sseConnected: false });
      updateSSEIndicator(false);
      sseSource?.close();
      sseSource = null;
      setTimeout(connectSSE, 5000);
    };
  } catch (e) {}
}

function disconnectSSE() {
  sseSource?.close();
  sseSource = null;
  setState({ sseConnected: false });
}

function updateSSEIndicator(connected) {
  const el = document.getElementById('sse-indicator');
  if (el) {
    el.style.background = connected ? 'var(--success)' : '#4b5563';
    el.title = connected ? 'Live updates connected' : 'Reconnecting...';
  }
}

function updateLiveStats(stats) {
  const fields = { 'stat-total-runs': stats.totalRuns, 'stat-running': stats.runningRuns, 'stat-completed': stats.completedRuns, 'stat-failed': stats.failedRuns };
  Object.entries(fields).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== String(val)) {
      el.textContent = val;
      el.classList.add('stat-flash');
      setTimeout(() => el.classList.remove('stat-flash'), 500);
    }
  });
}

function refreshRunsIfVisible() {
  if (_state.view === 'runs' || _state.view === 'dashboard') {
    setTimeout(() => loadAndRenderPage(), 500);
  }
}

function refreshStats() {
  if (_state.view === 'dashboard') setTimeout(() => loadAndRenderPage(), 1000);
}

// ============================================================
// UTILITIES
// ============================================================
const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function fmtTime(iso) { if (!iso) return '—'; const d = new Date(iso); const diff = Date.now() - d.getTime(); if (diff < 60000) return 'just now'; if (diff < 3600000) return `${Math.floor(diff/60000)}m ago`; if (diff < 86400000) return `${Math.floor(diff/3600000)}h ago`; return d.toLocaleDateString(); }
function fmtDuration(ms) { if (!ms) return '—'; if (ms < 1000) return `${ms}ms`; if (ms < 60000) return `${(ms/1000).toFixed(1)}s`; return `${Math.floor(ms/60000)}m ${Math.floor((ms%60000)/1000)}s`; }
function fmtBytes(b) { if (b < 1024) return b + 'B'; if (b < 1048576) return (b/1024).toFixed(1) + 'KB'; return (b/1048576).toFixed(1) + 'MB'; }
function escapeHtml(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function getStatusBadge(status) {
  const cfg = {
    COMPLETED: ['badge-success','fa-check-circle'], FAILED: ['badge-danger','fa-times-circle'],
    RUNNING: ['badge-info','fa-spinner fa-spin'], PENDING: ['badge-gray','fa-clock'],
    TIMEOUT: ['badge-warning','fa-exclamation-triangle'], SKIPPED: ['badge-gray','fa-minus-circle'],
    connected: ['badge-success','fa-plug'], expired: ['badge-danger','fa-unlink'], error: ['badge-danger','fa-exclamation'],
  };
  const [cls, icon] = cfg[status] || ['badge-gray','fa-circle'];
  return `<span class="badge ${cls}"><i class="fas ${icon}" style="font-size:10px;margin-right:3px"></i>${status}</span>`;
}

function getTriggerIcon(type) {
  return {SCHEDULE:'fa-clock',WEBHOOK:'fa-bolt',EXTENSION_BROWSER:'fa-puzzle-piece',EXTENSION_VSCODE:'fa-code',MANUAL:'fa-hand-pointer'}[type] || 'fa-bolt';
}

function getLangIcon(lang) {
  const icons = {javascript:'fab fa-js-square',typescript:'fab fa-js-square',python:'fab fa-python',html:'fab fa-html5',css:'fab fa-css3-alt',json:'fas fa-brackets-curly',sql:'fas fa-database',bash:'fas fa-terminal',shell:'fas fa-terminal',markdown:'fab fa-markdown',ruby:'fas fa-gem',go:'fas fa-code',rust:'fas fa-cog',java:'fab fa-java',php:'fab fa-php'};
  return icons[lang] || 'fas fa-file-code';
}

function getLangColor(lang) {
  const colors = {javascript:'#f7df1e',typescript:'#3178c6',python:'#3776ab',html:'#e34f26',css:'#1572b6',json:'#000',sql:'#e88c00',bash:'#89e051',ruby:'#cc342d',go:'#00acd7',rust:'#ce422b',java:'#f89917',php:'#8892be'};
  return colors[lang] || '#94a3b8';
}

function showNotification(msg, type = 'info') {
  const tc = document.getElementById('toast-container');
  if (!tc) return;
  const el = document.createElement('div');
  el.className = `toast ${type} fade-in`;
  const icons = {success:'fa-check-circle',error:'fa-times-circle',info:'fa-info-circle',warning:'fa-exclamation-triangle'};
  const colors = {success:'var(--success)',error:'var(--danger)',info:'var(--info)',warning:'var(--warning)'};
  el.innerHTML = `<i class="fas ${icons[type]||'fa-info-circle'}" style="color:${colors[type]||'var(--info)'}"></i><span>${escapeHtml(msg)}</span><button onclick="this.parentElement.remove()" style="background:none;border:none;color:var(--text-dim);cursor:pointer;margin-left:auto;padding:0 2px"><i class="fas fa-times"></i></button>`;
  tc.appendChild(el);
  setTimeout(() => { if (el.parentNode) { el.style.transition='all .3s'; el.style.opacity='0'; el.style.transform='translateX(100%)'; setTimeout(()=>el.remove(), 300); } }, 4000);
}

// ============================================================
// ROUTER
// ============================================================
function navigate(view, params = {}) {
  setState({ view, params });
  renderApp();
}

// ============================================================
// AUTH PAGES
// ============================================================
function renderLogin() {
  return `
  <div style="min-height:100vh;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:24px">
    <div style="width:100%;max-width:420px">
      <div style="text-align:center;margin-bottom:32px">
        <div style="width:56px;height:56px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:14px;display:flex;align-items:center;justify-content:center;margin:0 auto 16px">
          <i class="fas fa-project-diagram" style="color:white;font-size:24px"></i>
        </div>
        <h1 style="font-size:26px;font-weight:800;color:var(--text);margin-bottom:6px">Welcome to <span class="gradient-text">FlowGraph</span></h1>
        <p style="color:var(--text-dim);font-size:14px">Visual automation platform for developers</p>
      </div>
      <div class="card" style="padding:28px">
        <div class="tabs" style="margin-bottom:24px">
          <div class="tab active" id="tab-login" onclick="switchAuthTab('login')">Sign In</div>
          <div class="tab" id="tab-register" onclick="switchAuthTab('register')">Create Account</div>
        </div>
        
        <!-- Login Form -->
        <div id="auth-login">
          <div style="margin-bottom:16px">
            <label class="field-label">Email</label>
            <input class="input-field" id="login-email" type="email" placeholder="you@example.com" value="demo@flowgraph.io" />
          </div>
          <div style="margin-bottom:20px">
            <label class="field-label">Password</label>
            <input class="input-field" id="login-password" type="password" placeholder="••••••••" value="demo1234" />
          </div>
          <button class="btn btn-primary" id="login-btn" onclick="doLogin()" style="width:100%;justify-content:center;padding:12px">
            <i class="fas fa-sign-in-alt"></i> Sign In
          </button>
          <div style="margin-top:16px;padding:12px;background:rgba(99,102,241,.08);border:1px solid rgba(99,102,241,.2);border-radius:8px;font-size:12px;color:var(--text-muted)">
            <i class="fas fa-info-circle" style="color:var(--primary-light);margin-right:6px"></i>
            <strong>Demo:</strong> demo@flowgraph.io / demo1234
          </div>
        </div>
        
        <!-- Register Form -->
        <div id="auth-register" style="display:none">
          <div style="margin-bottom:14px">
            <label class="field-label">Full Name</label>
            <input class="input-field" id="reg-name" type="text" placeholder="Alex Johnson" />
          </div>
          <div style="margin-bottom:14px">
            <label class="field-label">Email</label>
            <input class="input-field" id="reg-email" type="email" placeholder="you@example.com" />
          </div>
          <div style="margin-bottom:20px">
            <label class="field-label">Password <span style="color:var(--text-dim)">(min 8 chars)</span></label>
            <input class="input-field" id="reg-password" type="password" placeholder="••••••••" />
          </div>
          <button class="btn btn-primary" onclick="doRegister()" style="width:100%;justify-content:center;padding:12px">
            <i class="fas fa-user-plus"></i> Create Account — It's Free
          </button>
        </div>
      </div>
      <div style="text-align:center;margin-top:20px;font-size:12px;color:var(--text-dim)">
        By signing in, you agree to our Terms of Service & Privacy Policy
      </div>
    </div>
  </div>`;
}

function switchAuthTab(tab) {
  document.getElementById('tab-login').classList.toggle('active', tab === 'login');
  document.getElementById('tab-register').classList.toggle('active', tab === 'register');
  document.getElementById('auth-login').style.display = tab === 'login' ? '' : 'none';
  document.getElementById('auth-register').style.display = tab === 'register' ? '' : 'none';
}

async function doLogin() {
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  if (!email || !password) { showNotification('Please enter email and password', 'warning'); return; }
  const btn = document.getElementById('login-btn');
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Signing in...';
  btn.disabled = true;
  try {
    const res = await api.json('POST', '/api/auth/login', { email, password });
    if (res.error) { showNotification(res.error, 'error'); btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> Sign In'; btn.disabled = false; return; }
    localStorage.setItem('fg_token', res.token);
    setState({ token: res.token, user: res.user, workspace: res.workspace, view: 'dashboard' });
    connectSSE();
    await loadAndRenderPage();
  } catch (e) { showNotification('Login failed: ' + e.message, 'error'); btn.innerHTML = '<i class="fas fa-sign-in-alt"></i> Sign In'; btn.disabled = false; }
}

async function doRegister() {
  const name = document.getElementById('reg-name').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  if (!name || !email || !password) { showNotification('All fields required', 'warning'); return; }
  try {
    const res = await api.json('POST', '/api/auth/register', { name, email, password });
    if (res.error) { showNotification(res.error, 'error'); return; }
    localStorage.setItem('fg_token', res.token);
    setState({ token: res.token, user: res.user, view: 'dashboard' });
    connectSSE();
    showNotification('Account created! Welcome to FlowGraph 🎉', 'success');
    await loadAndRenderPage();
  } catch (e) { showNotification('Registration failed: ' + e.message, 'error'); }
}

async function doLogout() {
  await api.json('POST', '/api/auth/logout').catch(() => {});
  localStorage.removeItem('fg_token');
  disconnectSSE();
  setState({ token: null, user: null, view: 'login', workflows: [], runs: [] });
  renderApp();
}

// ============================================================
// SHELL LAYOUT
// ============================================================
function renderShell(content) {
  const u = _state.user;
  const navItems = [
    { id:'dashboard', icon:'fa-home', label:'Dashboard' },
    { id:'workflows', icon:'fa-sitemap', label:'Workflows' },
    { id:'runs', icon:'fa-play-circle', label:'Run History', badge: _state.runningCount > 0 ? _state.runningCount : null },
    { id:'integrations', icon:'fa-plug', label:'Integrations' },
    { id:'templates', icon:'fa-th-large', label:'Templates' },
    { id:'ide', icon:'fa-code', label:'FlowGraph IDE', highlight: true },
  ];
  
  return `
  <div style="display:flex;min-height:100vh">
    <nav class="sidebar">
      <div style="padding:16px;border-bottom:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:10px">
          <div style="width:34px;height:34px;background:linear-gradient(135deg,#6366f1,#8b5cf6);border-radius:9px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
            <i class="fas fa-project-diagram" style="color:white;font-size:15px"></i>
          </div>
          <div>
            <div style="font-weight:800;font-size:15px;color:var(--text)">FlowGraph</div>
            <div style="font-size:10px;color:var(--text-dim);display:flex;align-items:center;gap:4px">
              <div id="sse-indicator" style="width:6px;height:6px;border-radius:50%;background:#4b5563;cursor:pointer" title="Connecting..." onclick="connectSSE()"></div>
              Live
            </div>
          </div>
        </div>
      </div>
      
      <div style="padding:10px 0;flex:1">
        ${navItems.map(item => `
          <div class="nav-item ${_state.view === item.id ? 'active' : ''} ${item.highlight ? 'nav-highlight' : ''}" onclick="navigate('${item.id}')">
            <i class="fas ${item.icon}" style="font-size:14px;width:16px;text-align:center"></i>
            <span>${item.label}</span>
            ${item.badge ? `<span class="badge badge-info" style="margin-left:auto;font-size:10px;min-width:18px;justify-content:center">${item.badge}</span>` : ''}
          </div>
        `).join('')}
        
        <div style="height:1px;background:var(--border);margin:8px 12px"></div>
        <div class="nav-item ${_state.view === 'settings' ? 'active' : ''}" onclick="navigate('settings')">
          <i class="fas fa-cog" style="font-size:14px;width:16px;text-align:center"></i>
          <span>Settings</span>
        </div>
      </div>
      
      <div style="padding:12px;border-top:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:10px;padding:8px;border-radius:8px;cursor:pointer" onclick="navigate('settings')" style="hover:background:var(--surface-3)">
          <div class="avatar">${u?.avatar || 'U'}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${u?.name || 'User'}</div>
            <div style="font-size:10px"><span class="badge badge-purple" style="font-size:9px">${u?.plan || 'Free'}</span></div>
          </div>
          <button class="btn btn-ghost" style="padding:4px 6px;font-size:11px" onclick="event.stopPropagation();doLogout()" title="Logout">
            <i class="fas fa-sign-out-alt"></i>
          </button>
        </div>
      </div>
    </nav>
    <div class="main-content">${content}</div>
  </div>`;
}

function renderTopbar(title, subtitle = '', actions = '') {
  return `<div class="topbar"><div style="flex:1"><div style="font-size:16px;font-weight:700;color:var(--text)">${title}</div>${subtitle ? `<div style="font-size:12px;color:var(--text-dim)">${subtitle}</div>` : ''}</div>${actions}</div>`;
}

// ============================================================
// DASHBOARD
// ============================================================
async function renderDashboard() {
  const [statsRes, recentRes] = await Promise.all([
    api.json('GET', '/api/runs/stats'),
    api.json('GET', '/api/runs?limit=5'),
  ]);
  
  const stats = statsRes;
  const recentRuns = recentRes.runs || [];
  const days = stats.runsLast7Days || [];
  const maxBar = Math.max(...days.map(d => d.count || 0), 1);

  return renderTopbar('Dashboard', 'Real-time automation overview', `
    <button class="btn btn-primary btn-sm" onclick="navigate('workflows')"><i class="fas fa-plus"></i> New Workflow</button>
  `) + `
  <div style="padding:20px" class="fade-in">
    <!-- Live Stats -->
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:20px">
      ${[
        { label:'Total Runs', id:'stat-total-runs', val: stats.total||0, icon:'fa-play', color:'var(--primary-light)', bg:'rgba(99,102,241,.1)', change:'+12%' },
        { label:'Success Rate', id:'stat-success', val: (stats.successRate||0)+'%', icon:'fa-check-circle', color:'var(--success)', bg:'rgba(34,197,94,.1)', change:'+2.1%' },
        { label:'Avg Duration', id:'stat-avg', val: fmtDuration(stats.avgDuration||0), icon:'fa-stopwatch', color:'var(--warning)', bg:'rgba(245,158,11,.1)', change:'-0.3s' },
        { label:'Running Now', id:'stat-running', val: stats.running||0, icon:'fa-circle-notch fa-spin', color:'var(--info)', bg:'rgba(59,130,246,.1)', change:`${stats.activeWorkflows||0} active` },
      ].map(s => `
        <div class="stat-card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px">
            <div style="font-size:12px;color:var(--text-muted)">${s.label}</div>
            <div style="width:30px;height:30px;background:${s.bg};border-radius:8px;display:flex;align-items:center;justify-content:center">
              <i class="fas ${s.icon}" style="color:${s.color};font-size:12px"></i>
            </div>
          </div>
          <div id="${s.id}" style="font-size:26px;font-weight:700;color:var(--text);margin-bottom:4px">${s.val}</div>
          <div style="font-size:11px;color:var(--text-dim)">${s.change}</div>
        </div>
      `).join('')}
    </div>

    <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:14px;margin-bottom:16px">
      <!-- Chart -->
      <div class="card" style="padding:18px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
          <div style="font-size:14px;font-weight:600">Runs — Last 7 Days</div>
          <span class="badge badge-info" style="font-size:10px"><span id="stat-total-runs-2">${stats.total||0}</span> total</span>
        </div>
        <div style="display:flex;align-items:flex-end;gap:8px;height:90px;margin-bottom:8px">
          ${days.map(d => `
            <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px" title="${d.date}: ${d.count} runs">
              <div style="width:100%;height:${Math.max(4, Math.round((d.count/maxBar)*80))}px;background:linear-gradient(to top, rgba(99,102,241,.5), rgba(99,102,241,.9));border-radius:4px 4px 0 0;cursor:pointer;transition:all .2s"
                onmouseover="this.style.background='#6366f1'" onmouseout="this.style.background='linear-gradient(to top,rgba(99,102,241,.5),rgba(99,102,241,.9))'"></div>
              <div style="font-size:10px;color:var(--text-dim)">${d.label}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Top Workflows -->
      <div class="card" style="padding:18px">
        <div style="font-size:14px;font-weight:600;margin-bottom:14px">Top Workflows</div>
        ${(stats.topWorkflows || []).length === 0 ? `<div style="color:var(--text-dim);font-size:13px">No runs yet</div>` : ''}
        ${(stats.topWorkflows || []).slice(0,4).map(w => `
          <div style="margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <div style="font-size:12px;color:var(--text);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${w.name}">${escapeHtml(w.name)}</div>
              <div style="font-size:11px;color:${w.successRate>95?'var(--success)':w.successRate>80?'var(--warning)':'var(--danger)'};font-weight:600">${w.successRate}%</div>
            </div>
            <div class="progress-bar"><div class="progress-fill" style="width:${w.successRate}%;background:${w.successRate>95?'var(--success)':w.successRate>80?'var(--warning)':'var(--danger)'}"></div></div>
            <div style="font-size:10px;color:var(--text-dim);margin-top:2px">${w.runs} runs</div>
          </div>
        `).join('')}
      </div>
    </div>

    <!-- Recent Runs + Quick Actions -->
    <div style="display:grid;grid-template-columns:1.8fr 1fr;gap:14px">
      <div class="card">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">
          <div style="font-size:14px;font-weight:600">Recent Activity</div>
          <button class="btn btn-ghost btn-sm" onclick="navigate('runs')">View All <i class="fas fa-arrow-right" style="font-size:10px"></i></button>
        </div>
        ${recentRuns.length === 0 ? `<div class="empty-state" style="padding:32px"><i class="fas fa-history" style="font-size:32px;opacity:.3;margin-bottom:8px"></i><div>No runs yet</div></div>` : ''}
        ${recentRuns.map(run => `
          <div class="table-row" style="grid-template-columns:1fr auto auto;align-items:center;cursor:pointer;padding:12px 18px" onclick="navigate('run-detail',{runId:'${run.id}'})">
            <div>
              <div style="font-size:13px;font-weight:500;color:var(--text)">${escapeHtml(run.workflowName)}</div>
              <div style="font-size:11px;color:var(--text-dim)"><i class="fas fa-clock" style="font-size:9px"></i> ${fmtTime(run.startedAt)} · ${fmtDuration(run.duration)}</div>
            </div>
            ${getStatusBadge(run.status)}
            <i class="fas fa-chevron-right" style="color:var(--text-dim);font-size:10px"></i>
          </div>
        `).join('')}
      </div>

      <div class="card" style="padding:18px">
        <div style="font-size:14px;font-weight:600;margin-bottom:14px">Quick Start</div>
        ${[
          { icon:'fa-project-diagram', label:'New Workflow', sub:'Visual builder', color:'var(--primary-light)', bg:'rgba(99,102,241,.1)', action:"navigate('workflows')" },
          { icon:'fa-code', label:'Open IDE', sub:'Multi-language editor', color:'var(--success)', bg:'rgba(34,197,94,.1)', action:"navigate('ide')" },
          { icon:'fa-th-large', label:'Templates', sub:'Browse 8+ templates', color:'var(--warning)', bg:'rgba(245,158,11,.1)', action:"navigate('templates')" },
          { icon:'fa-plug', label:'Connect Service', sub:'Notion, Slack, GitHub...', color:'var(--info)', bg:'rgba(59,130,246,.1)', action:"navigate('integrations')" },
        ].map(a => `
          <button class="btn btn-outline" style="justify-content:flex-start;gap:10px;padding:10px 12px;margin-bottom:8px;width:100%;text-align:left" onclick="${a.action}">
            <div style="width:28px;height:28px;background:${a.bg};border-radius:7px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
              <i class="fas ${a.icon}" style="color:${a.color};font-size:12px"></i>
            </div>
            <div><div style="font-weight:600;font-size:12px">${a.label}</div><div style="font-size:10px;color:var(--text-dim)">${a.sub}</div></div>
          </button>
        `).join('')}
        
        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
          <div style="font-size:11px;color:var(--text-dim);margin-bottom:6px">Shortcuts</div>
          ${[['⌘N','New Workflow'],['⌘S','Save'],['⌘R','Run'],['⌘K','Command Palette']].map(([k,l])=>`
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);margin-bottom:4px"><span>${l}</span><kbd class="kbd">${k}</kbd></div>
          `).join('')}
        </div>
      </div>
    </div>
  </div>`;
}

// ============================================================
// WORKFLOWS
// ============================================================
async function renderWorkflows() {
  const data = await api.json('GET', '/api/workflows');
  const wfs = data.workflows || [];
  
  return renderTopbar('Workflows', `${wfs.length} workflows in your workspace`, `
    <div style="display:flex;gap:8px">
      <input class="input-field" placeholder="Search..." style="width:180px" oninput="filterWFCards(this.value)" />
      <button class="btn btn-primary btn-sm" onclick="showNewWorkflowModal()"><i class="fas fa-plus"></i> New</button>
    </div>
  `) + `
  <div style="padding:20px" class="fade-in">
    ${wfs.length === 0 ? `
      <div class="empty-state" style="padding:80px">
        <div style="width:72px;height:72px;border:2px dashed var(--border);border-radius:16px;display:flex;align-items:center;justify-content:center;margin-bottom:16px">
          <i class="fas fa-sitemap" style="font-size:24px;opacity:.3"></i>
        </div>
        <div style="font-size:18px;font-weight:600;margin-bottom:8px">No workflows yet</div>
        <div style="color:var(--text-dim);margin-bottom:20px">Create your first automation workflow</div>
        <button class="btn btn-primary" onclick="showNewWorkflowModal()"><i class="fas fa-plus"></i> Create Workflow</button>
      </div>
    ` : `
    <div id="wf-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">
      ${wfs.map(wf => renderWFCard(wf)).join('')}
    </div>`}
  </div>`;
}

function renderWFCard(wf) {
  const trigColors = {SCHEDULE:'#f59e0b',WEBHOOK:'#3b82f6',EXTENSION_BROWSER:'#8b5cf6',EXTENSION_VSCODE:'#06b6d4',MANUAL:'#6b7280'};
  const col = trigColors[wf.triggerType] || '#6b7280';
  const nodeCount = wf.graph?.nodes?.length || 0;
  
  return `
    <div class="workflow-card" id="wf-card-${wf.id}" data-name="${escapeHtml(wf.name.toLowerCase())}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px">
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:600;color:var(--text);margin-bottom:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(wf.name)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            <span class="badge" style="background:rgba(255,255,255,.04);color:${col};font-size:10px;border:1px solid ${col}33">
              <i class="fas ${getTriggerIcon(wf.triggerType)}" style="font-size:9px;margin-right:3px"></i>${wf.triggerType.replace('_',' ')}
            </span>
            <span class="badge badge-gray" style="font-size:10px">v${wf.version}</span>
            ${nodeCount > 0 ? `<span class="badge badge-gray" style="font-size:10px">${nodeCount} nodes</span>` : ''}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          <div style="width:7px;height:7px;border-radius:50%;background:${wf.isActive?'var(--success)':'#4b5563'};${wf.isActive?'box-shadow:0 0 6px var(--success)':''}" title="${wf.isActive?'Active':'Inactive'}"></div>
        </div>
      </div>
      ${wf.description ? `<div style="font-size:12px;color:var(--text-dim);margin-bottom:10px;line-height:1.4">${escapeHtml(wf.description)}</div>` : ''}
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--text-dim);border-top:1px solid var(--border);padding-top:10px">
        <span><i class="fas fa-clock" style="font-size:9px"></i> ${fmtTime(wf.updatedAt)}</span>
        <div style="display:flex;gap:4px">
          <button class="btn btn-ghost btn-sm icon-btn" onclick="event.stopPropagation();openBuilder('${wf.id}')" title="Edit"><i class="fas fa-edit"></i></button>
          <button class="btn btn-ghost btn-sm icon-btn" onclick="event.stopPropagation();runWorkflow('${wf.id}')" title="Run Now"><i class="fas fa-play"></i></button>
          <button class="btn btn-ghost btn-sm icon-btn" onclick="event.stopPropagation();navigate('runs',{workflowId:'${wf.id}'})" title="Run History"><i class="fas fa-history"></i></button>
          <button class="btn btn-ghost btn-sm icon-btn" onclick="event.stopPropagation();toggleWF('${wf.id}',${!wf.isActive})" title="${wf.isActive?'Pause':'Activate'}">
            <i class="fas fa-${wf.isActive?'pause':'play'}"></i>
          </button>
          <button class="btn btn-ghost btn-sm icon-btn" style="color:var(--danger)" onclick="event.stopPropagation();deleteWF('${wf.id}')" title="Delete"><i class="fas fa-trash"></i></button>
        </div>
      </div>
    </div>`;
}

function filterWFCards(q) {
  document.querySelectorAll('[data-name]').forEach(el => {
    el.style.display = el.dataset.name?.includes(q.toLowerCase()) ? '' : 'none';
  });
}

async function runWorkflow(id) {
  showNotification('Starting workflow...', 'info');
  const res = await api.json('POST', `/api/workflows/${id}/run`, {});
  if (res.error) showNotification(res.error, 'error');
  else { showNotification('Workflow started! Check Run History.', 'success'); if (_state.view === 'runs') loadAndRenderPage(); }
}

async function toggleWF(id, active) {
  await api.json('PUT', `/api/workflows/${id}`, { isActive: active });
  showNotification(`Workflow ${active ? 'activated' : 'paused'}`, 'success');
  loadAndRenderPage();
}

async function deleteWF(id) {
  if (!confirm('Delete this workflow? All run history will be preserved.')) return;
  await api.json('DELETE', `/api/workflows/${id}`);
  showNotification('Workflow deleted', 'success');
  loadAndRenderPage();
}

function showNewWorkflowModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'new-wf-modal';
  modal.innerHTML = `
    <div class="modal fade-in" style="max-width:500px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:24px">
        <div style="font-size:18px;font-weight:700">Create Workflow</div>
        <button class="btn btn-ghost btn-sm" onclick="document.getElementById('new-wf-modal').remove()"><i class="fas fa-times"></i></button>
      </div>
      <div style="margin-bottom:14px">
        <label class="field-label">Workflow Name *</label>
        <input class="input-field" id="nwf-name" placeholder="e.g. Notion → Slack Digest" />
      </div>
      <div style="margin-bottom:14px">
        <label class="field-label">Description</label>
        <textarea class="input-field" id="nwf-desc" rows="2" placeholder="What does this workflow do?"></textarea>
      </div>
      <div style="margin-bottom:14px">
        <label class="field-label">Trigger Type</label>
        <select class="input-field" id="nwf-trigger">
          <option value="MANUAL">Manual</option>
          <option value="SCHEDULE">Schedule (Cron)</option>
          <option value="WEBHOOK">Webhook</option>
          <option value="EXTENSION_BROWSER">Browser Extension</option>
          <option value="EXTENSION_VSCODE">VS Code Extension</option>
        </select>
      </div>
      <div style="margin-bottom:20px">
        <label class="field-label">Tags (comma-separated)</label>
        <input class="input-field" id="nwf-tags" placeholder="automation, slack, notion" />
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn btn-ghost" onclick="document.getElementById('new-wf-modal').remove()">Cancel</button>
        <button class="btn btn-outline" onclick="createWFAndOpen()"><i class="fas fa-save"></i> Create & Edit Later</button>
        <button class="btn btn-primary" onclick="createWFAndBuild()"><i class="fas fa-project-diagram"></i> Create & Open Builder</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  document.getElementById('nwf-name').focus();
}

async function createWFAndOpen() { await createWF(); document.getElementById('new-wf-modal')?.remove(); loadAndRenderPage(); }
async function createWFAndBuild() { const wf = await createWF(); document.getElementById('new-wf-modal')?.remove(); openBuilder(wf?.id); }

async function createWF() {
  const name = document.getElementById('nwf-name')?.value?.trim();
  if (!name) { showNotification('Workflow name required', 'warning'); return null; }
  const tags = (document.getElementById('nwf-tags')?.value || '').split(',').map(t => t.trim()).filter(Boolean);
  const res = await api.json('POST', '/api/workflows', {
    name, description: document.getElementById('nwf-desc')?.value || '',
    triggerType: document.getElementById('nwf-trigger')?.value || 'MANUAL', tags,
    graph: { nodes: [], edges: [] },
  });
  if (res.error) { showNotification(res.error, 'error'); return null; }
  showNotification('Workflow created!', 'success');
  return res;
}

// ============================================================
// WORKFLOW BUILDER
// ============================================================
let bldNodes = [], bldEdges = [], bldWF = null, selNode = null, bldDirty = false;
let canvasPan = { x: 0, y: 0 }, canvasZoom = 1;
let draggingNode = null, dragOffset = { x: 0, y: 0 };
let connectingFrom = null;

async function openBuilder(wfId) {
  navigate('builder', { workflowId: wfId });
}

async function renderBuilder() {
  const wfId = _state.params?.workflowId;
  if (wfId) {
    bldWF = await api.json('GET', `/api/workflows/${wfId}`);
    bldNodes = bldWF?.graph?.nodes ? JSON.parse(JSON.stringify(bldWF.graph.nodes)) : [];
    bldEdges = bldWF?.graph?.edges ? JSON.parse(JSON.stringify(bldWF.graph.edges)) : [];
  } else {
    bldWF = null; bldNodes = []; bldEdges = [];
  }
  selNode = null; bldDirty = false;

  const paletteGroups = {
    'Triggers': [
      { type:'trigger', sub:'SCHEDULE', icon:'fa-clock', label:'Schedule', col:'#c4b5fd' },
      { type:'trigger', sub:'WEBHOOK', icon:'fa-bolt', label:'Webhook', col:'#c4b5fd' },
      { type:'trigger', sub:'EXTENSION_BROWSER', icon:'fa-puzzle-piece', label:'Browser', col:'#c4b5fd' },
      { type:'trigger', sub:'EXTENSION_VSCODE', icon:'fa-code', label:'VS Code', col:'#c4b5fd' },
      { type:'trigger', sub:'MANUAL', icon:'fa-hand-pointer', label:'Manual', col:'#c4b5fd' },
    ],
    'Actions': [
      { type:'action', sub:'http', icon:'fa-globe', label:'HTTP Request', col:'#93c5fd' },
      { type:'action', sub:'notion', icon:'fa-book', label:'Notion', col:'#93c5fd' },
      { type:'action', sub:'slack', icon:'fab fa-slack', label:'Slack', col:'#93c5fd' },
      { type:'action', sub:'github', icon:'fab fa-github', label:'GitHub', col:'#93c5fd' },
      { type:'action', sub:'google', icon:'fab fa-google', label:'Google', col:'#93c5fd' },
      { type:'action', sub:'email', icon:'fa-envelope', label:'Email', col:'#93c5fd' },
    ],
    'Logic': [
      { type:'condition', sub:'equals', icon:'fa-code-branch', label:'Condition', col:'#a3e635' },
      { type:'transform', sub:'template', icon:'fa-file-code', label:'Template', col:'#fbbf24' },
      { type:'transform', sub:'map', icon:'fa-exchange-alt', label:'Map Array', col:'#fbbf24' },
      { type:'transform', sub:'filter', icon:'fa-filter', label:'Filter', col:'#fbbf24' },
      { type:'transform', sub:'delay', icon:'fa-hourglass-half', label:'Delay', col:'#fbbf24' },
    ],
  };

  return `
  <div style="display:flex;height:calc(100vh - 56px);flex-direction:column">
    <!-- Builder toolbar -->
    <div style="height:46px;background:var(--surface);border-bottom:1px solid var(--border);display:flex;align-items:center;padding:0 12px;gap:8px;flex-shrink:0">
      <button class="btn btn-ghost btn-sm" onclick="navigate('workflows')"><i class="fas fa-arrow-left"></i></button>
      <div style="width:1px;height:20px;background:var(--border)"></div>
      <input id="bld-name" class="input-field" value="${escapeHtml(bldWF?.name || 'Untitled Workflow')}" style="font-weight:600;background:transparent;border-color:transparent;font-size:13px;width:200px" oninput="bldDirty=true" />
      <select id="bld-trigger" class="input-field" style="font-size:11px;width:auto" onchange="bldDirty=true">
        ${['SCHEDULE','WEBHOOK','EXTENSION_BROWSER','EXTENSION_VSCODE','MANUAL'].map(t=>`<option value="${t}" ${bldWF?.triggerType===t?'selected':''}>${t.replace('_',' ')}</option>`).join('')}
      </select>
      <div style="flex:1"></div>
      <div style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text-dim)">
        <button class="btn btn-ghost btn-sm icon-btn" onclick="bldZoom(-0.1)" title="Zoom Out"><i class="fas fa-search-minus"></i></button>
        <span id="bld-zoom-label" style="font-size:11px;min-width:40px;text-align:center">${Math.round(canvasZoom*100)}%</span>
        <button class="btn btn-ghost btn-sm icon-btn" onclick="bldZoom(0.1)" title="Zoom In"><i class="fas fa-search-plus"></i></button>
        <button class="btn btn-ghost btn-sm icon-btn" onclick="bldResetView()" title="Reset View"><i class="fas fa-compress-arrows-alt"></i></button>
      </div>
      <div style="width:1px;height:20px;background:var(--border)"></div>
      <button class="btn btn-ghost btn-sm" onclick="bldClear()"><i class="fas fa-trash"></i></button>
      <button class="btn btn-outline btn-sm" onclick="bldSave()"><i class="fas fa-save"></i> Save</button>
      <button class="btn btn-primary btn-sm" onclick="bldRun()"><i class="fas fa-play"></i> Run</button>
    </div>
    
    <div style="display:flex;flex:1;overflow:hidden">
      <!-- Palette -->
      <div style="width:210px;border-right:1px solid var(--border);background:var(--surface);overflow-y:auto;flex-shrink:0;padding-bottom:20px">
        ${Object.entries(paletteGroups).map(([grp, items]) => `
          <div style="padding:10px 12px 6px;font-size:10px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em">${grp}</div>
          ${items.map(n => `
            <div class="node-palette-item" draggable="true" style="margin:2px 8px"
              ondragstart="paletteDragStart(event,'${n.type}','${n.sub}','${n.label}')"
              onclick="addCanvasNode('${n.type}','${n.sub}','${n.label}')">
              <i class="${n.icon.startsWith('fab')?n.icon:'fas '+n.icon}" style="color:${n.col};font-size:12px;width:14px;text-align:center"></i>
              <span style="color:var(--text);font-size:12px">${n.label}</span>
            </div>
          `).join('')}
        `).join('')}
      </div>

      <!-- Canvas -->
      <div id="bld-canvas-wrap" style="flex:1;overflow:hidden;position:relative;cursor:grab"
        ondragover="event.preventDefault()"
        ondrop="canvasDrop(event)"
        onmousedown="canvasPanStart(event)"
        onwheel="canvasWheel(event)">
        <svg id="bld-svg" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible">
          <defs>
            <pattern id="bld-grid" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="translate(${canvasPan.x%40},${canvasPan.y%40})">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1a1a2e" stroke-width="1"/>
            </pattern>
            <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
              <path d="M0,0 L0,6 L8,3 z" fill="#4f46e5"/>
            </marker>
          </defs>
          <rect width="100%" height="100%" fill="url(#bld-grid)"/>
          <g id="bld-edges-g" transform="translate(${canvasPan.x},${canvasPan.y}) scale(${canvasZoom})"></g>
        </svg>
        <div id="bld-nodes-layer" style="position:absolute;inset:0;pointer-events:none">
          <div id="bld-nodes-container" style="position:absolute;left:${canvasPan.x}px;top:${canvasPan.y}px;transform-origin:0 0;transform:scale(${canvasZoom})"></div>
        </div>
        ${bldNodes.length === 0 ? `
          <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;flex-direction:column;gap:12px;color:var(--text-dim)">
            <div style="width:64px;height:64px;border:2px dashed var(--border);border-radius:14px;display:flex;align-items:center;justify-content:center">
              <i class="fas fa-project-diagram" style="font-size:22px;opacity:.3"></i>
            </div>
            <div style="font-size:15px;font-weight:600">Empty Canvas</div>
            <div style="font-size:12px">Drag nodes from the palette to get started</div>
          </div>` : ''}
      </div>

      <!-- Properties Panel -->
      <div id="bld-panel" style="width:0;overflow:hidden;border-left:1px solid var(--border);background:var(--surface-2);transition:width .2s;flex-shrink:0"></div>
    </div>
  </div>`;
}

// Builder functions
function paletteDragStart(e, type, sub, label) {
  e.dataTransfer.setData('fg-node-type', type);
  e.dataTransfer.setData('fg-node-sub', sub);
  e.dataTransfer.setData('fg-node-label', label);
}

function canvasDrop(e) {
  e.preventDefault();
  const type = e.dataTransfer.getData('fg-node-type');
  const sub = e.dataTransfer.getData('fg-node-sub');
  const label = e.dataTransfer.getData('fg-node-label');
  if (!type) return;
  const wrap = document.getElementById('bld-canvas-wrap');
  const r = wrap.getBoundingClientRect();
  const x = (e.clientX - r.left - canvasPan.x) / canvasZoom;
  const y = (e.clientY - r.top - canvasPan.y) / canvasZoom;
  addCanvasNode(type, sub, label, x - 90, y - 30);
}

function addCanvasNode(type, sub, label, x, y) {
  const id = `${type}_${Date.now()}`;
  const pos = { x: x ?? 100 + bldNodes.length * 220, y: y ?? 200 };
  const data = { label };
  if (type === 'trigger') data.triggerType = sub;
  if (type === 'action') { data.service = sub; data.action = ''; }
  if (type === 'condition') data.conditionType = sub;
  if (type === 'transform') data.transformType = sub;
  data.config = {};
  bldNodes.push({ id, type, position: pos, data });
  bldDirty = true;
  refreshCanvas();
  showNotification(`Added ${label}`, 'info');
}

function refreshCanvas() {
  const container = document.getElementById('bld-nodes-container');
  const edgesG = document.getElementById('bld-edges-g');
  if (!container || !edgesG) return;
  
  container.innerHTML = bldNodes.map(n => renderCanvasNode(n)).join('');
  edgesG.innerHTML = bldEdges.map(e => renderEdge(e)).join('');
  
  const panel = document.getElementById('bld-panel');
  if (panel) {
    panel.style.width = selNode ? '280px' : '0';
    panel.innerHTML = selNode ? renderNodePanel(selNode) : '';
  }
}

const nodeColors = {
  trigger: { grad:'linear-gradient(135deg,#2d1b69,#1a0f3f)', border:'#6d28d9', color:'#c4b5fd' },
  action: { grad:'linear-gradient(135deg,#1e3a6e,#0c2040)', border:'#1e40af', color:'#93c5fd' },
  condition: { grad:'linear-gradient(135deg,#1a3800,#0d2400)', border:'#365314', color:'#a3e635' },
  transform: { grad:'linear-gradient(135deg,#3b2800,#2a1a00)', border:'#92400e', color:'#fbbf24' },
};

function renderCanvasNode(n) {
  const s = nodeColors[n.type] || nodeColors.action;
  const isSel = selNode?.id === n.id;
  const nodeIcon = getNodeIcon(n);
  const desc = getNodeDesc(n);
  
  return `
    <div class="canvas-node" id="cn-${n.id}" 
      style="position:absolute;left:${n.position.x}px;top:${n.position.y}px;min-width:170px;max-width:200px;border-radius:10px;pointer-events:all;cursor:pointer;user-select:none;${isSel?'box-shadow:0 0 0 2px #6366f1,0 8px 24px rgba(0,0,0,.5)':'box-shadow:0 4px 12px rgba(0,0,0,.4)'}"
      onclick="selectCanvasNode('${n.id}')"
      onmousedown="nodeMouseDown(event,'${n.id}')">
      <div style="padding:9px 12px;border-radius:10px 10px 0 0;background:${s.grad};border:1px solid ${s.border};border-bottom:none;display:flex;align-items:center;gap:8px">
        <i class="${nodeIcon}" style="color:${s.color};font-size:12px;flex-shrink:0"></i>
        <span style="font-size:12px;font-weight:600;color:${s.color};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(n.data.label)}</span>
        <button onclick="event.stopPropagation();deleteCanvasNode('${n.id}')" style="margin-left:auto;background:none;border:none;color:rgba(255,255,255,.3);cursor:pointer;font-size:10px;padding:0;flex-shrink:0">✕</button>
      </div>
      <div style="padding:8px 12px;border-radius:0 0 10px 10px;background:#16162a;border:1px solid ${s.border};border-top:none;font-size:11px;color:var(--text-dim)">${desc}</div>
      <div class="node-handle handle-in" id="hin-${n.id}" title="Connect input" onmousedown="event.stopPropagation();startConnect(event,'${n.id}','in')" style="position:absolute;left:-6px;top:50%;transform:translateY(-50%);width:12px;height:12px;background:#22c55e;border:2px solid #0a0a14;border-radius:50%;cursor:crosshair;z-index:5"></div>
      <div class="node-handle handle-out" id="hout-${n.id}" title="Drag to connect" onmousedown="event.stopPropagation();startConnect(event,'${n.id}','out')" style="position:absolute;right:-6px;top:50%;transform:translateY(-50%);width:12px;height:12px;background:#6366f1;border:2px solid #0a0a14;border-radius:50%;cursor:crosshair;z-index:5"></div>
    </div>`;
}

function renderEdge(e) {
  const from = bldNodes.find(n => n.id === e.source);
  const to = bldNodes.find(n => n.id === e.target);
  if (!from || !to) return '';
  const x1 = from.position.x + 200, y1 = from.position.y + 38;
  const x2 = to.position.x, y2 = to.position.y + 38;
  const cx1 = x1 + 60, cx2 = x2 - 60;
  return `<g>
    <path d="M${x1},${y1} C${cx1},${y1} ${cx2},${y2} ${x2},${y2}" fill="none" stroke="#4f46e5" stroke-width="2" marker-end="url(#arrow)" ${e.label?'stroke-dasharray="6,3"':''} />
    ${e.label ? `<text x="${(x1+x2)/2}" y="${(y1+y2)/2-8}" fill="#6b7280" font-size="10" text-anchor="middle">${e.label}</text>` : ''}
    <circle cx="${x1}" cy="${y1}" r="3" fill="#6366f1"/>
  </g>`;
}

function getNodeIcon(n) {
  if (n.type === 'trigger') {
    return { SCHEDULE:'fas fa-clock', WEBHOOK:'fas fa-bolt', EXTENSION_BROWSER:'fas fa-puzzle-piece', EXTENSION_VSCODE:'fas fa-code', MANUAL:'fas fa-hand-pointer' }[n.data.triggerType] || 'fas fa-bolt';
  }
  if (n.type === 'action') {
    return { notion:'fas fa-book', slack:'fab fa-slack', github:'fab fa-github', google:'fab fa-google', http:'fas fa-globe', email:'fas fa-envelope' }[n.data.service] || 'fas fa-play';
  }
  if (n.type === 'condition') return 'fas fa-code-branch';
  return 'fas fa-exchange-alt';
}

function getNodeDesc(n) {
  if (n.type === 'trigger') {
    if (n.data.triggerType === 'SCHEDULE') return `<i class="fas fa-clock" style="margin-right:4px"></i>${n.data.config?.cron || 'No cron set'}`;
    if (n.data.triggerType === 'WEBHOOK') return `POST /webhook/${n.id.slice(-8)}`;
    return n.data.triggerType;
  }
  if (n.type === 'action') return `${n.data.service || '?'} · ${n.data.action || 'select action'}`;
  if (n.type === 'condition') return `${n.data.config?.field || 'field'} ${n.data.conditionType || '='} ${n.data.config?.value || 'value'}`;
  if (n.type === 'transform') return n.data.transformType || 'transform';
  return '';
}

// Node drag
function nodeMouseDown(e, id) {
  if (e.target.closest('.node-handle') || e.target.tagName === 'BUTTON') return;
  e.stopPropagation();
  draggingNode = id;
  const n = bldNodes.find(n => n.id === id);
  dragOffset = { x: (e.clientX - canvasPan.x) / canvasZoom - n.position.x, y: (e.clientY - canvasPan.y) / canvasZoom - n.position.y };
  document.addEventListener('mousemove', nodeMouseMove);
  document.addEventListener('mouseup', nodeMouseUp);
}

function nodeMouseMove(e) {
  if (!draggingNode) return;
  const n = bldNodes.find(n => n.id === draggingNode);
  if (!n) return;
  n.position.x = (e.clientX - canvasPan.x) / canvasZoom - dragOffset.x;
  n.position.y = (e.clientY - canvasPan.y) / canvasZoom - dragOffset.y;
  const el = document.getElementById(`cn-${draggingNode}`);
  if (el) { el.style.left = n.position.x + 'px'; el.style.top = n.position.y + 'px'; }
  const edgesG = document.getElementById('bld-edges-g');
  if (edgesG) edgesG.innerHTML = bldEdges.map(e => renderEdge(e)).join('');
  bldDirty = true;
}

function nodeMouseUp() {
  draggingNode = null;
  document.removeEventListener('mousemove', nodeMouseMove);
  document.removeEventListener('mouseup', nodeMouseUp);
}

// Canvas pan
let panStart = null, isPanning = false;
function canvasPanStart(e) {
  if (e.target.closest('.canvas-node') || e.target.closest('.node-handle')) return;
  isPanning = true;
  panStart = { x: e.clientX - canvasPan.x, y: e.clientY - canvasPan.y };
  document.addEventListener('mousemove', canvasPanMove);
  document.addEventListener('mouseup', canvasPanEnd);
}
function canvasPanMove(e) {
  if (!isPanning) return;
  canvasPan.x = e.clientX - panStart.x;
  canvasPan.y = e.clientY - panStart.y;
  const c = document.getElementById('bld-nodes-container');
  const g = document.getElementById('bld-edges-g');
  const pat = document.getElementById('bld-grid');
  if (c) { c.style.left = canvasPan.x + 'px'; c.style.top = canvasPan.y + 'px'; }
  if (g) g.setAttribute('transform', `translate(${canvasPan.x},${canvasPan.y}) scale(${canvasZoom})`);
  if (pat) pat.setAttribute('patternTransform', `translate(${canvasPan.x%40},${canvasPan.y%40})`);
}
function canvasPanEnd() { isPanning = false; document.removeEventListener('mousemove', canvasPanMove); document.removeEventListener('mouseup', canvasPanEnd); }

function canvasWheel(e) {
  e.preventDefault();
  const delta = e.deltaY > 0 ? -0.05 : 0.05;
  bldZoom(delta);
}

function bldZoom(delta) {
  canvasZoom = Math.max(0.3, Math.min(2, canvasZoom + delta));
  const c = document.getElementById('bld-nodes-container');
  const g = document.getElementById('bld-edges-g');
  const label = document.getElementById('bld-zoom-label');
  if (c) c.style.transform = `scale(${canvasZoom})`;
  if (g) g.setAttribute('transform', `translate(${canvasPan.x},${canvasPan.y}) scale(${canvasZoom})`);
  if (label) label.textContent = Math.round(canvasZoom*100) + '%';
}

function bldResetView() { canvasPan = {x:0,y:0}; canvasZoom = 1; refreshCanvas(); }

// Node connection
let connectLine = null;
function startConnect(e, nodeId, side) {
  e.stopPropagation(); e.preventDefault();
  connectingFrom = { nodeId, side };
  document.addEventListener('mousemove', drawConnectLine);
  document.addEventListener('mouseup', endConnect);
}
function drawConnectLine(e) {
  if (!connectingFrom) return;
  let svg = document.getElementById('bld-svg');
  let line = document.getElementById('connect-preview-line');
  if (!line) { line = document.createElementNS('http://www.w3.org/2000/svg','line'); line.id='connect-preview-line'; line.setAttribute('stroke','#6366f1'); line.setAttribute('stroke-width','2'); line.setAttribute('stroke-dasharray','6,3'); svg.appendChild(line); }
  const n = bldNodes.find(n => n.id === connectingFrom.nodeId);
  const wrap = document.getElementById('bld-canvas-wrap');
  const r = wrap.getBoundingClientRect();
  const x1 = (n.position.x + (connectingFrom.side==='out'?200:0)) * canvasZoom + canvasPan.x;
  const y1 = (n.position.y + 38) * canvasZoom + canvasPan.y;
  line.setAttribute('x1', x1); line.setAttribute('y1', y1);
  line.setAttribute('x2', e.clientX - r.left); line.setAttribute('y2', e.clientY - r.top);
}
function endConnect(e) {
  document.removeEventListener('mousemove', drawConnectLine);
  document.removeEventListener('mouseup', endConnect);
  document.getElementById('connect-preview-line')?.remove();
  
  if (!connectingFrom) return;
  // Check if mouse is over a node handle
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const targetHandle = el?.closest('.node-handle');
  const targetNode = targetHandle?.id?.replace(/^(hin|hout)-/, '');
  
  if (targetNode && targetNode !== connectingFrom.nodeId) {
    const src = connectingFrom.side === 'out' ? connectingFrom.nodeId : targetNode;
    const tgt = connectingFrom.side === 'out' ? targetNode : connectingFrom.nodeId;
    const exists = bldEdges.find(e => e.source===src && e.target===tgt);
    if (!exists) {
      bldEdges.push({ id: `e_${Date.now()}`, source: src, target: tgt });
      bldDirty = true;
      refreshCanvas();
      showNotification('Nodes connected', 'success');
    }
  }
  connectingFrom = null;
}

function selectCanvasNode(id) {
  selNode = bldNodes.find(n => n.id === id) || null;
  // Update selection highlight
  document.querySelectorAll('.canvas-node').forEach(el => { el.style.boxShadow = '0 4px 12px rgba(0,0,0,.4)'; });
  if (selNode) {
    const el = document.getElementById(`cn-${id}`);
    if (el) el.style.boxShadow = '0 0 0 2px #6366f1, 0 8px 24px rgba(0,0,0,.5)';
  }
  const panel = document.getElementById('bld-panel');
  if (panel) { panel.style.width = selNode ? '280px' : '0'; panel.innerHTML = selNode ? renderNodePanel(selNode) : ''; }
}

function deleteCanvasNode(id) {
  bldNodes = bldNodes.filter(n => n.id !== id);
  bldEdges = bldEdges.filter(e => e.source !== id && e.target !== id);
  if (selNode?.id === id) selNode = null;
  bldDirty = true; refreshCanvas();
}

function renderNodePanel(n) {
  const configForms = {
    trigger_SCHEDULE: `<div><label class="field-label">Cron Expression</label><input class="input-field" value="${n.data.config?.cron||''}" placeholder="0 9 * * 1-5" onchange="updateNodeCfg('${n.id}','cron',this.value)"/><div style="margin-top:6px;font-size:11px;color:var(--text-dim)">Common: <code style="color:var(--primary-light)">0 9 * * 1-5</code> (weekdays 9am)<br><code style="color:var(--primary-light)">*/30 * * * *</code> (every 30min)</div></div>`,
    trigger_WEBHOOK: `<div><label class="field-label">Webhook URL (auto-generated)</label><div class="input-field" style="font-size:11px;color:var(--text-dim);font-family:monospace;word-break:break-all">POST /api/workflows/webhook/${bldWF?.webhookSecret || 'save-first'}</div></div>`,
    trigger_MANUAL: `<div style="font-size:12px;color:var(--text-dim)">Trigger manually via Run button or API call.</div>`,
    trigger_EXTENSION_BROWSER: `<div style="font-size:12px;color:var(--text-dim)"><i class="fas fa-puzzle-piece" style="margin-right:6px;color:var(--primary-light)"></i>Triggered by the FlowGraph Chrome/Firefox extension capturing page context.</div>`,
    trigger_EXTENSION_VSCODE: `<div style="font-size:12px;color:var(--text-dim)"><i class="fas fa-code" style="margin-right:6px;color:var(--info)"></i>Triggered by the FlowGraph VS Code extension from your editor context.</div>`,
    action: `<div>
      <label class="field-label">Service</label>
      <select class="input-field" style="margin-bottom:10px" onchange="updateNodeData('${n.id}','service',this.value)">
        ${['http','notion','slack','github','google','email'].map(s=>`<option ${n.data.service===s?'selected':''}>${s}</option>`).join('')}
      </select>
      <label class="field-label">Action</label>
      <select class="input-field" style="margin-bottom:10px" onchange="updateNodeData('${n.id}','action',this.value)">
        ${['query_database','create_page','update_page','post_message','send_email','http_get','http_post','add_label','create_issue','list_repos'].map(a=>`<option ${n.data.action===a?'selected':''}>${a}</option>`).join('')}
      </select>
      ${n.data.service==='http'?`<label class="field-label">URL</label><input class="input-field" value="${n.data.config?.url||''}" placeholder="https://api.example.com/..." onchange="updateNodeCfg('${n.id}','url',this.value)"/>`:''}
      ${n.data.service==='slack'?`<label class="field-label" style="margin-top:8px">Channel</label><input class="input-field" value="${n.data.config?.channel||''}" placeholder="#general" onchange="updateNodeCfg('${n.id}','channel',this.value)"/>`:''}
    </div>`,
    condition: `<div>
      <label class="field-label">Field Path</label><input class="input-field" style="margin-bottom:8px" value="${n.data.config?.field||''}" placeholder="data.action" onchange="updateNodeCfg('${n.id}','field',this.value)"/>
      <label class="field-label">Operator</label>
      <select class="input-field" style="margin-bottom:8px" onchange="updateNodeData('${n.id}','conditionType',this.value)">
        ${['equals','not_equals','contains','greater_than','less_than','exists','truthy'].map(o=>`<option ${n.data.conditionType===o?'selected':''}>${o}</option>`).join('')}
      </select>
      <label class="field-label">Value</label><input class="input-field" value="${n.data.config?.value||''}" placeholder="opened" onchange="updateNodeCfg('${n.id}','value',this.value)"/>
    </div>`,
    transform: `<div>
      <label class="field-label">Transform Type</label>
      <select class="input-field" style="margin-bottom:8px" onchange="updateNodeData('${n.id}','transformType',this.value)">
        ${['map','filter','template','reduce','delay'].map(t=>`<option ${n.data.transformType===t?'selected':''}>${t}</option>`).join('')}
      </select>
      <label class="field-label">Template / Expression</label>
      <textarea class="input-field" rows="3" style="font-family:monospace;font-size:11px;resize:vertical" placeholder="{{title}} — {{status}}" onchange="updateNodeCfg('${n.id}','template',this.value)">${n.data.config?.template||''}</textarea>
      <div style="margin-top:4px;font-size:11px;color:var(--text-dim)">Use <code style="color:var(--primary-light)">{{field}}</code> syntax</div>
    </div>`,
  };
  
  const cfgKey = n.type === 'trigger' ? `trigger_${n.data.triggerType}` : n.type;
  const cfgHtml = configForms[cfgKey] || configForms[n.type] || '';
  
  return `
    <div style="padding:14px;height:100%;overflow-y:auto">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div style="font-size:13px;font-weight:700">Node Config</div>
        <button class="btn btn-ghost" style="padding:3px 7px;font-size:11px" onclick="selNode=null;refreshCanvas()">✕</button>
      </div>
      <label class="field-label">Label</label>
      <input class="input-field" style="margin-bottom:12px" value="${escapeHtml(n.data.label)}" onchange="updateNodeData('${n.id}','label',this.value);refreshCanvas()"/>
      <div style="border-top:1px solid var(--border);padding-top:12px;margin-bottom:12px">
        <div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--text-dim);margin-bottom:10px">Configuration</div>
        ${cfgHtml}
      </div>
      <div style="border-top:1px solid var(--border);padding-top:10px">
        <div style="font-size:10px;color:var(--text-dim)">ID: <code style="color:var(--text-muted)">${n.id}</code></div>
        <div style="font-size:10px;color:var(--text-dim);margin-top:4px">Type: <code style="color:var(--text-muted)">${n.type}</code></div>
      </div>
    </div>`;
}

function updateNodeData(id, key, val) { const n = bldNodes.find(n=>n.id===id); if(n){n.data[key]=val;bldDirty=true;refreshCanvas();} }
function updateNodeCfg(id, key, val) { const n = bldNodes.find(n=>n.id===id); if(n){n.data.config={...(n.data.config||{}),[key]:val};bldDirty=true;} }

function bldClear() { if(bldNodes.length===0)return; if(!confirm('Clear all nodes?'))return; bldNodes=[];bldEdges=[];selNode=null;bldDirty=true;renderApp(); }

async function bldSave() {
  const name = document.getElementById('bld-name')?.value?.trim() || 'Untitled';
  const triggerType = document.getElementById('bld-trigger')?.value || 'MANUAL';
  const payload = { name, triggerType, graph: { nodes: bldNodes, edges: bldEdges } };
  try {
    if (bldWF?.id) {
      bldWF = await api.json('PUT', `/api/workflows/${bldWF.id}`, payload);
    } else {
      bldWF = await api.json('POST', '/api/workflows', payload);
      navigate('builder', { workflowId: bldWF.id });
    }
    bldDirty = false;
    showNotification('Workflow saved!', 'success');
  } catch(e) { showNotification('Save failed: '+e.message, 'error'); }
}

async function bldRun() {
  if (bldNodes.length === 0) { showNotification('Add nodes first', 'warning'); return; }
  await bldSave();
  if (bldWF?.id) { await runWorkflow(bldWF.id); navigate('runs'); }
}

// ============================================================
// RUNS
// ============================================================
async function renderRuns() {
  const wfId = _state.params?.workflowId;
  const statusFilter = _state.params?.status || '';
  const url = `/api/runs${wfId ? `?workflowId=${wfId}` : ''}${statusFilter ? `${wfId?'&':'?'}status=${statusFilter}` : ''}`;
  const data = await api.json('GET', url);
  const runs = data.runs || [];
  
  return renderTopbar('Run History', `${data.total || 0} total runs`, `
    <div style="display:flex;gap:8px;align-items:center">
      <select class="input-field" style="font-size:12px;width:auto" onchange="navigate('runs',{status:this.value||undefined})">
        <option value="">All Status</option>
        ${['COMPLETED','FAILED','RUNNING','PENDING'].map(s=>`<option ${statusFilter===s?'selected':''}>${s}</option>`).join('')}
      </select>
      <button class="btn btn-ghost btn-sm" onclick="loadAndRenderPage()"><i class="fas fa-sync"></i></button>
    </div>
  `) + `
  <div class="fade-in">
    <div style="display:grid;grid-template-columns:1.5fr 1fr 1fr 1fr 90px;padding:10px 20px;font-size:10px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid var(--border);background:var(--surface)">
      <div>Workflow</div><div>Status</div><div>Started</div><div>Duration</div><div>Actions</div>
    </div>
    ${runs.length === 0 ? `<div class="empty-state" style="padding:60px"><i class="fas fa-history" style="font-size:40px;opacity:.3;margin-bottom:12px"></i><div>No runs found</div></div>` : ''}
    ${runs.map(run => `
      <div class="table-row" style="grid-template-columns:1.5fr 1fr 1fr 1fr 90px;align-items:center;padding:13px 20px;cursor:pointer" onclick="navigate('run-detail',{runId:'${run.id}'})">
        <div>
          <div style="font-size:13px;font-weight:500;color:var(--text);margin-bottom:2px">${escapeHtml(run.workflowName)}</div>
          <div style="font-size:10px;color:var(--text-dim);font-family:monospace">${run.id}</div>
        </div>
        <div>${getStatusBadge(run.status)}</div>
        <div style="font-size:12px;color:var(--text-muted)">${fmtTime(run.startedAt)}</div>
        <div style="font-size:12px;color:var(--text-muted)">${fmtDuration(run.duration)}</div>
        <div style="display:flex;gap:4px" onclick="event.stopPropagation()">
          <button class="btn btn-ghost btn-sm icon-btn" onclick="retryRun('${run.id}')" title="Retry"><i class="fas fa-redo" style="font-size:11px"></i></button>
          <button class="btn btn-ghost btn-sm icon-btn" onclick="navigate('run-detail',{runId:'${run.id}'})" title="View Detail"><i class="fas fa-eye" style="font-size:11px"></i></button>
        </div>
      </div>
    `).join('')}
  </div>`;
}

async function retryRun(id) {
  await api.json('POST', `/api/runs/${id}/retry`);
  showNotification('Retry started!', 'success');
  loadAndRenderPage();
}

async function renderRunDetail() {
  const run = await api.json('GET', `/api/runs/${_state.params?.runId}`);
  if (run.error) return `<div style="padding:40px;color:var(--danger)">${run.error}</div>`;
  
  const dotColors = {COMPLETED:'var(--success)',FAILED:'var(--danger)',RUNNING:'var(--info)',PENDING:'#4b5563',SKIPPED:'#4b5563'};
  
  return renderTopbar(escapeHtml(run.workflowName), `Run ${run.id}`, `
    <div style="display:flex;gap:8px">
      <button class="btn btn-ghost btn-sm" onclick="history.back()"><i class="fas fa-arrow-left"></i> Back</button>
      <button class="btn btn-outline btn-sm" onclick="retryRun('${run.id}')"><i class="fas fa-redo"></i> Retry</button>
      ${run.workflowId ? `<button class="btn btn-primary btn-sm" onclick="navigate('builder',{workflowId:'${run.workflowId}'})"><i class="fas fa-edit"></i> Edit Workflow</button>` : ''}
    </div>
  `) + `
  <div style="padding:20px" class="fade-in">
    <div class="card" style="padding:16px;margin-bottom:16px;display:grid;grid-template-columns:repeat(5,1fr);gap:16px">
      ${[
        ['Status', getStatusBadge(run.status)],
        ['Started', run.startedAt ? new Date(run.startedAt).toLocaleTimeString() : '—'],
        ['Completed', run.completedAt ? new Date(run.completedAt).toLocaleTimeString() : '—'],
        ['Duration', fmtDuration(run.duration)],
        ['Steps', `${run.steps?.filter(s=>s.status==='COMPLETED').length||0} / ${run.steps?.length||0} done`],
      ].map(([l,v])=>`<div><div style="font-size:10px;color:var(--text-dim);text-transform:uppercase;margin-bottom:4px">${l}</div><div style="font-size:13px">${v}</div></div>`).join('')}
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
      <!-- Timeline -->
      <div class="card" style="padding:18px">
        <div style="font-size:14px;font-weight:600;margin-bottom:14px">Step Timeline</div>
        <div class="step-timeline">
          ${(run.steps || []).map((step, i) => `
            <div class="step-item" onclick="document.getElementById('sd-${i}').style.display=document.getElementById('sd-${i}').style.display==='none'?'block':'none'" style="cursor:pointer">
              <div class="step-dot" style="background:${dotColors[step.status]||'#4b5563'};min-width:20px">
                <i class="fas ${step.status==='COMPLETED'?'fa-check':step.status==='FAILED'?'fa-times':step.status==='RUNNING'?'fa-spinner fa-spin':'fa-clock'}" style="color:white;font-size:9px"></i>
              </div>
              <div style="flex:1">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
                  <div style="font-size:12px;font-weight:600;color:var(--text)">${escapeHtml(step.nodeName||step.nodeId)}</div>
                  <div style="font-size:11px;color:var(--text-dim)">${fmtDuration(step.duration)}</div>
                </div>
                ${step.error ? `<div style="font-size:11px;color:var(--danger);background:rgba(239,68,68,.05);border:1px solid rgba(239,68,68,.2);border-radius:4px;padding:4px 6px;margin-top:4px">${escapeHtml(step.error)}</div>` : ''}
                <div id="sd-${i}" style="display:none;margin-top:8px">
                  ${step.output ? `<pre style="font-size:10px;color:var(--text-muted);background:var(--surface-3);border-radius:6px;padding:8px;overflow:auto;max-height:100px">${escapeHtml(JSON.stringify(step.output,null,2))}</pre>` : ''}
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Output & Logs -->
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card" style="padding:16px">
          <div style="font-size:13px;font-weight:600;margin-bottom:10px">Output</div>
          <pre style="font-size:11px;color:var(--text-muted);overflow:auto;max-height:140px;background:var(--surface-3);padding:10px;border-radius:8px">${escapeHtml(JSON.stringify(run.output||{},null,2))}</pre>
        </div>
        <div class="card" style="padding:16px;flex:1">
          <div style="font-size:13px;font-weight:600;margin-bottom:10px">Execution Log</div>
          <div style="background:var(--surface-3);border-radius:8px;padding:8px;max-height:200px;overflow-y:auto;font-family:monospace;font-size:11px">
            ${(run.logs||[]).map(line => {
              const cls = line.includes('ERROR')||line.includes('✗')||line.includes('FAILED') ? 'error' : line.includes('✓')||line.includes('completed') ? 'success' : 'info';
              return `<div class="run-log-line ${cls}">${escapeHtml(line)}</div>`;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

// ============================================================
// INTEGRATIONS
// ============================================================
const integrationDefs = [
  { id:'notion', name:'Notion', desc:'Databases, pages, blocks', icon:'fas fa-book', color:'#94a3b8', bg:'rgba(148,163,184,.1)', scopes:['read_content','update_content','insert_content'] },
  { id:'google', name:'Google', desc:'Drive, Gmail, Calendar, Sheets', icon:'fab fa-google', color:'#4285F4', bg:'rgba(66,133,244,.1)', scopes:['drive.readonly','gmail.send','calendar.events'] },
  { id:'slack', name:'Slack', desc:'Messages, channels, webhooks', icon:'fab fa-slack', color:'#4A154B', bg:'rgba(74,21,75,.2)', scopes:['chat:write','channels:read','users:read'] },
  { id:'github', name:'GitHub', desc:'Repos, PRs, issues, webhooks', icon:'fab fa-github', color:'#f0f6fc', bg:'rgba(240,246,252,.05)', scopes:['repo','write:issues','read:user'] },
  { id:'airtable', name:'Airtable', desc:'Bases, records, views', icon:'fas fa-table', color:'#18BFFF', bg:'rgba(24,191,255,.1)', scopes:['data.records:read','data.records:write'] },
  { id:'linear', name:'Linear', desc:'Issues, cycles, projects', icon:'fas fa-circle-dot', color:'#5E6AD2', bg:'rgba(94,106,210,.1)', scopes:['issues:create','issues:read'] },
  { id:'stripe', name:'Stripe', desc:'Payments, customers, events', icon:'fab fa-stripe', color:'#635BFF', bg:'rgba(99,91,255,.1)', scopes:['read:payment_intents','read:customers'] },
  { id:'sendgrid', name:'SendGrid', desc:'Transactional email', icon:'fas fa-envelope', color:'#1A82E2', bg:'rgba(26,130,226,.1)', scopes:['mail.send'] },
];

async function renderIntegrations() {
  const data = await api.json('GET', '/api/credentials');
  const creds = data.credentials || [];
  
  return renderTopbar('Integrations', 'Connect external services via OAuth') + `
  <div style="padding:20px" class="fade-in">
    ${creds.length > 0 ? `
    <div style="margin-bottom:24px">
      <div style="font-size:15px;font-weight:600;margin-bottom:12px">Connected (${creds.length})</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px">
        ${creds.map(cr => {
          const def = integrationDefs.find(d => d.id === cr.service) || { name: cr.service, icon:'fas fa-plug', color:'#94a3b8', bg:'rgba(148,163,184,.1)' };
          return `
          <div class="integration-card">
            <div style="display:flex;gap:12px;align-items:flex-start;margin-bottom:12px">
              <div style="width:40px;height:40px;background:${def.bg};border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <i class="${def.icon}" style="color:${def.color};font-size:18px"></i>
              </div>
              <div style="flex:1">
                <div style="font-size:14px;font-weight:600;margin-bottom:4px">${def.name}</div>
                ${getStatusBadge(cr.status)}
              </div>
            </div>
            <div style="font-size:11px;color:var(--text-dim);margin-bottom:10px">
              <div><i class="fas fa-shield-alt" style="margin-right:4px"></i>${(cr.scopes||[]).join(', ')}</div>
              <div><i class="fas fa-history" style="margin-right:4px"></i>Last: ${fmtTime(cr.lastUsed)}</div>
              ${cr.expiresAt ? `<div><i class="fas fa-clock" style="margin-right:4px;color:${new Date(cr.expiresAt)<new Date()?'var(--danger)':''}"></i>Expires: ${fmtTime(cr.expiresAt)}</div>` : '<div><i class="fas fa-infinity" style="margin-right:4px"></i>No expiry</div>'}
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-outline btn-sm" onclick="reconnectIntegration('${cr.service}')"><i class="fas fa-sync"></i> Reconnect</button>
              <button class="btn btn-danger btn-sm" onclick="disconnectIntegration('${cr.id}')"><i class="fas fa-unlink"></i> Remove</button>
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>` : ''}
    
    <div>
      <div style="font-size:15px;font-weight:600;margin-bottom:12px">Available Integrations</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px">
        ${integrationDefs.filter(d => !creds.find(c => c.service === d.id)).map(svc => `
          <div class="integration-card">
            <div style="display:flex;gap:12px;align-items:center;margin-bottom:10px">
              <div style="width:40px;height:40px;background:${svc.bg};border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <i class="${svc.icon}" style="color:${svc.color};font-size:18px"></i>
              </div>
              <div>
                <div style="font-size:14px;font-weight:600">${svc.name}</div>
                <div style="font-size:11px;color:var(--text-dim)">${svc.desc}</div>
              </div>
            </div>
            <div style="font-size:11px;color:var(--text-dim);margin-bottom:10px">
              <i class="fas fa-key" style="margin-right:4px"></i>Scopes: ${svc.scopes.join(', ')}
            </div>
            <button class="btn btn-primary btn-sm" style="width:100%;justify-content:center" onclick="connectIntegration('${svc.id}','${svc.name}')">
              <i class="fas fa-plug"></i> Connect ${svc.name}
            </button>
          </div>`).join('')}
      </div>
    </div>
  </div>`;
}

async function connectIntegration(service, name) {
  showNotification(`Connecting ${name}... (OAuth flow — paste your token)`, 'info');
  const token = prompt(`Enter your ${name} API token or OAuth token:\n(In production, this redirects to ${name}'s OAuth flow)`);
  if (!token) return;
  const res = await api.json('POST', '/api/credentials', { service, accessToken: token, scopes: integrationDefs.find(d=>d.id===service)?.scopes || [] });
  if (res.error) showNotification(res.error, 'error');
  else { showNotification(`${name} connected!`, 'success'); loadAndRenderPage(); }
}

async function reconnectIntegration(service) {
  showNotification(`Reconnecting ${service}...`, 'info');
  loadAndRenderPage();
}

async function disconnectIntegration(id) {
  if (!confirm('Disconnect this service?')) return;
  await api.json('DELETE', `/api/credentials/${id}`);
  showNotification('Service disconnected', 'success');
  loadAndRenderPage();
}

// ============================================================
// TEMPLATES (working - imports to builder)
// ============================================================
const templateDefs = [
  { id:'t1', name:'Notion Weekly Digest', desc:'Fetch Notion pages daily and post formatted digest to Slack every Monday', category:'Productivity', tags:['notion','slack','schedule'], triggerType:'SCHEDULE', rating:4.8, uses:1247, author:'FlowGraph Team',
    graph:{nodes:[{id:'t1n1',type:'trigger',position:{x:80,y:200},data:{label:'Schedule',triggerType:'SCHEDULE',config:{cron:'0 9 * * 1'}}},{id:'t1n2',type:'action',position:{x:300,y:200},data:{label:'Fetch Notion',service:'notion',action:'query_database',config:{database_id:'YOUR_DB_ID'}}},{id:'t1n3',type:'transform',position:{x:520,y:200},data:{label:'Format Digest',transformType:'template',config:{template:'• {{title}} — {{status}}'}}},{id:'t1n4',type:'action',position:{x:740,y:200},data:{label:'Post to Slack',service:'slack',action:'post_message',config:{channel:'#updates'}}}],edges:[{id:'e1',source:'t1n1',target:'t1n2'},{id:'e2',source:'t1n2',target:'t1n3'},{id:'e3',source:'t1n3',target:'t1n4'}]}},
  { id:'t2', name:'GitHub PR → Notify', desc:'When a PR is opened on GitHub, auto-create a Linear issue and add a review label', category:'Engineering', tags:['github','linear','webhook'], triggerType:'WEBHOOK', rating:4.6, uses:892, author:'Community',
    graph:{nodes:[{id:'t2n1',type:'trigger',position:{x:80,y:200},data:{label:'GitHub Webhook',triggerType:'WEBHOOK',config:{event:'pull_request'}}},{id:'t2n2',type:'condition',position:{x:300,y:200},data:{label:'PR Opened?',conditionType:'equals',config:{field:'action',value:'opened'}}},{id:'t2n3',type:'action',position:{x:520,y:120},data:{label:'Create Issue',service:'http',action:'http_post',config:{url:'https://api.linear.app/graphql'}}},{id:'t2n4',type:'action',position:{x:520,y:290},data:{label:'Add Label',service:'github',action:'add_label',config:{label:'needs-review'}}}],edges:[{id:'e1',source:'t2n1',target:'t2n2'},{id:'e2',source:'t2n2',target:'t2n3',label:'true'},{id:'e3',source:'t2n2',target:'t2n4',label:'false'}]}},
  { id:'t3', name:'HTTP Webhook Relay', desc:'Receive webhook payloads and relay them to multiple downstream services', category:'DevOps', tags:['webhook','http','relay'], triggerType:'WEBHOOK', rating:4.5, uses:634, author:'FlowGraph Team',
    graph:{nodes:[{id:'t3n1',type:'trigger',position:{x:80,y:200},data:{label:'Webhook In',triggerType:'WEBHOOK',config:{}}},{id:'t3n2',type:'transform',position:{x:300,y:200},data:{label:'Parse Payload',transformType:'map',config:{}}},{id:'t3n3',type:'action',position:{x:520,y:200},data:{label:'Relay HTTP',service:'http',action:'http_post',config:{url:'https://your-service.com/api'}}}],edges:[{id:'e1',source:'t3n1',target:'t3n2'},{id:'e2',source:'t3n2',target:'t3n3'}]}},
  { id:'t4', name:'Browser Capture → Notion', desc:'Save current page context from browser extension to a Notion database', category:'Research', tags:['browser','notion','extension'], triggerType:'EXTENSION_BROWSER', rating:4.7, uses:421, author:'Community',
    graph:{nodes:[{id:'t4n1',type:'trigger',position:{x:80,y:200},data:{label:'Browser Extension',triggerType:'EXTENSION_BROWSER',config:{}}},{id:'t4n2',type:'transform',position:{x:300,y:200},data:{label:'Extract Data',transformType:'template',config:{template:'{{title}} - {{url}}'}}},{id:'t4n3',type:'action',position:{x:520,y:200},data:{label:'Save to Notion',service:'notion',action:'create_page',config:{database_id:'YOUR_DB_ID'}}}],edges:[{id:'e1',source:'t4n1',target:'t4n2'},{id:'e2',source:'t4n2',target:'t4n3'}]}},
  { id:'t5', name:'Dead Letter Monitor', desc:'Monitor failed runs and send email/Slack alert with diagnostic data', category:'DevOps', tags:['monitoring','email','schedule'], triggerType:'SCHEDULE', rating:4.4, uses:318, author:'FlowGraph Team',
    graph:{nodes:[{id:'t5n1',type:'trigger',position:{x:80,y:200},data:{label:'Schedule Check',triggerType:'SCHEDULE',config:{cron:'*/15 * * * *'}}},{id:'t5n2',type:'action',position:{x:300,y:200},data:{label:'Check Failures',service:'http',action:'http_get',config:{url:'https://api.flowgraph.io/runs?status=FAILED'}}},{id:'t5n3',type:'condition',position:{x:520,y:200},data:{label:'Failures > 0?',conditionType:'greater_than',config:{field:'total',value:'0'}}},{id:'t5n4',type:'action',position:{x:740,y:120},data:{label:'Send Alert',service:'email',action:'send_email',config:{to:'ops@company.com',subject:'FlowGraph Alert'}}}],edges:[{id:'e1',source:'t5n1',target:'t5n2'},{id:'e2',source:'t5n2',target:'t5n3'},{id:'e3',source:'t5n3',target:'t5n4',label:'true'}]}},
  { id:'t6', name:'VS Code Git Logger', desc:'Log git commits from VS Code extension to a shared team Notion database', category:'Engineering', tags:['vscode','git','notion'], triggerType:'EXTENSION_VSCODE', rating:4.3, uses:276, author:'Community',
    graph:{nodes:[{id:'t6n1',type:'trigger',position:{x:80,y:200},data:{label:'VS Code Event',triggerType:'EXTENSION_VSCODE',config:{}}},{id:'t6n2',type:'transform',position:{x:300,y:200},data:{label:'Format Commit',transformType:'template',config:{template:'{{message}} by {{author}}'}}},{id:'t6n3',type:'action',position:{x:520,y:200},data:{label:'Log to Notion',service:'notion',action:'create_page',config:{database_id:'TEAM_DB'}}}],edges:[{id:'e1',source:'t6n1',target:'t6n2'},{id:'e2',source:'t6n2',target:'t6n3'}]}},
  { id:'t7', name:'Stripe → CRM Welcome', desc:'On payment, create CRM entry and send personalized welcome email', category:'Sales', tags:['stripe','email','webhook'], triggerType:'WEBHOOK', rating:4.9, uses:547, author:'FlowGraph Team',
    graph:{nodes:[{id:'t7n1',type:'trigger',position:{x:80,y:200},data:{label:'Stripe Webhook',triggerType:'WEBHOOK',config:{event:'payment_intent.succeeded'}}},{id:'t7n2',type:'condition',position:{x:300,y:200},data:{label:'Status OK?',conditionType:'equals',config:{field:'status',value:'succeeded'}}},{id:'t7n3',type:'transform',position:{x:520,y:200},data:{label:'Build Email',transformType:'template',config:{template:'Welcome {{customer_email}}!'}}},{id:'t7n4',type:'action',position:{x:740,y:200},data:{label:'Send Welcome',service:'email',action:'send_email',config:{subject:'Welcome!'}}}],edges:[{id:'e1',source:'t7n1',target:'t7n2'},{id:'e2',source:'t7n2',target:'t7n3',label:'true'},{id:'e3',source:'t7n3',target:'t7n4'}]}},
  { id:'t8', name:'Daily HTTP Health Check', desc:'Poll API endpoints every 5 minutes and alert on failure', category:'DevOps', tags:['http','monitoring','schedule'], triggerType:'SCHEDULE', rating:4.6, uses:389, author:'Community',
    graph:{nodes:[{id:'t8n1',type:'trigger',position:{x:80,y:200},data:{label:'Every 5 min',triggerType:'SCHEDULE',config:{cron:'*/5 * * * *'}}},{id:'t8n2',type:'action',position:{x:300,y:200},data:{label:'HTTP Health',service:'http',action:'http_get',config:{url:'https://your-api.com/health'}}},{id:'t8n3',type:'condition',position:{x:520,y:200},data:{label:'Status 200?',conditionType:'equals',config:{field:'status',value:'200'}}},{id:'t8n4',type:'action',position:{x:740,y:120},data:{label:'Alert Slack',service:'slack',action:'post_message',config:{channel:'#alerts'}}}],edges:[{id:'e1',source:'t8n1',target:'t8n2'},{id:'e2',source:'t8n2',target:'t8n3'},{id:'e3',source:'t8n3',target:'t8n4',label:'false'}]}},
];

async function renderTemplates() {
  const cats = ['All', ...new Set(templateDefs.map(t => t.category))];
  
  return renderTopbar('Template Marketplace', `${templateDefs.length} ready-to-use workflow templates`, `
    <input class="input-field" placeholder="Search templates..." style="width:200px" oninput="filterTemplates(this.value)" />
  `) + `
  <div style="padding:20px" class="fade-in">
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:20px">
      ${cats.map((c,i) => `<button class="btn ${i===0?'btn-primary':'btn-outline'} btn-sm" id="tcat-${c}" onclick="filterTemplatesCat('${c}')">${c}</button>`).join('')}
    </div>
    <div id="template-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px">
      ${templateDefs.map(t => renderTemplateCard(t)).join('')}
    </div>
  </div>`;
}

function renderTemplateCard(t) {
  const catColors = {Productivity:'#6366f1',Engineering:'#3b82f6',Data:'#22c55e',Research:'#f59e0b',DevOps:'#ef4444',Sales:'#8b5cf6',Analytics:'#06b6d4'};
  const col = catColors[t.category] || '#6366f1';
  const stars = '★'.repeat(Math.floor(t.rating)) + '☆'.repeat(5-Math.floor(t.rating));
  
  return `
    <div class="workflow-card" data-category="${t.category}" data-name="${t.name.toLowerCase()}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px">
        <span class="badge" style="background:${col}22;color:${col}">${t.category}</span>
        <span class="badge badge-gray" style="font-size:10px"><i class="fas ${getTriggerIcon(t.triggerType)}" style="font-size:9px;margin-right:3px"></i>${t.triggerType.replace('_',' ')}</span>
      </div>
      <div style="font-size:14px;font-weight:600;margin-bottom:6px;color:var(--text)">${escapeHtml(t.name)}</div>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">${escapeHtml(t.desc)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px">
        ${t.tags.map(tag=>`<span class="badge badge-gray" style="font-size:10px">#${tag}</span>`).join('')}
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid var(--border);padding-top:10px">
        <div style="font-size:11px;color:var(--text-dim)"><span style="color:#f59e0b">${stars}</span> ${t.rating} · ${t.uses.toLocaleString()} uses</div>
        <button class="btn btn-primary btn-sm" onclick="importTemplate('${t.id}')" style="font-size:11px">
          <i class="fas fa-download"></i> Use Template
        </button>
      </div>
    </div>`;
}

function filterTemplates(q) {
  document.querySelectorAll('[data-name]').forEach(el => { el.style.display = el.dataset.name?.includes(q.toLowerCase()) ? '' : 'none'; });
}

function filterTemplatesCat(cat) {
  document.querySelectorAll('[id^="tcat-"]').forEach(btn => btn.className = 'btn btn-outline btn-sm');
  const btn = document.getElementById(`tcat-${cat}`);
  if (btn) btn.className = 'btn btn-primary btn-sm';
  document.querySelectorAll('[data-category]').forEach(el => {
    el.style.display = (cat === 'All' || el.dataset.category === cat) ? '' : 'none';
  });
}

async function importTemplate(id) {
  const tpl = templateDefs.find(t => t.id === id);
  if (!tpl) return;
  const res = await api.json('POST', '/api/workflows', {
    name: tpl.name, description: tpl.desc,
    triggerType: tpl.triggerType, tags: tpl.tags,
    graph: tpl.graph,
  });
  if (res.error) { showNotification(res.error, 'error'); return; }
  showNotification(`"${tpl.name}" imported! Opening builder...`, 'success');
  navigate('builder', { workflowId: res.id });
}

// ============================================================
// FLOWGRAPH IDE
// ============================================================
let ideProject = null, ideActiveFile = null, ideContent = {}, termOutput = [], termHistory = [], termHistIdx = -1;

async function renderIDE() {
  const data = await api.json('GET', '/api/code/projects');
  const projects = data.projects || [];
  
  if (!ideProject && projects.length > 0) {
    ideProject = await api.json('GET', `/api/code/projects/${projects[0].id}`);
    if (ideProject.files?.length > 0) ideActiveFile = ideProject.files[0];
  }

  return `
  <div style="display:flex;height:calc(100vh - 56px);overflow:hidden">
    <!-- File Explorer -->
    <div style="width:220px;border-right:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;flex-shrink:0">
      <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
        <div style="font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em">Explorer</div>
        <div style="display:flex;gap:2px">
          <button class="btn btn-ghost" style="padding:3px 6px;font-size:11px" onclick="showNewProjectModal()" title="New Project"><i class="fas fa-folder-plus"></i></button>
          ${ideProject ? `<button class="btn btn-ghost" style="padding:3px 6px;font-size:11px" onclick="addNewFile()" title="New File"><i class="fas fa-file-plus"></i></button>` : ''}
        </div>
      </div>
      
      <!-- Project selector -->
      <div style="padding:8px 12px;border-bottom:1px solid var(--border)">
        <select class="input-field" style="font-size:11px" onchange="switchProject(this.value)">
          ${projects.map(p => `<option value="${p.id}" ${ideProject?.id===p.id?'selected':''}>${escapeHtml(p.name)}</option>`).join('')}
        </select>
      </div>
      
      <!-- Files -->
      <div style="flex:1;overflow-y:auto;padding:6px 0">
        ${ideProject ? (ideProject.files||[]).map(f => `
          <div class="ide-file-item ${ideActiveFile?.id===f.id?'active':''}" onclick="openFile('${f.id}')" style="display:flex;align-items:center;gap:8px;padding:6px 12px;cursor:pointer;${ideActiveFile?.id===f.id?'background:rgba(99,102,241,.1);color:var(--primary-light)':'color:var(--text-muted)'}">
            <i class="${getLangIcon(f.language)}" style="color:${getLangColor(f.language)};font-size:12px;width:14px;text-align:center"></i>
            <span style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(f.name)}</span>
            <button onclick="event.stopPropagation();deleteFile('${f.id}')" style="background:none;border:none;color:transparent;cursor:pointer;font-size:10px;padding:0" class="file-delete-btn">✕</button>
          </div>
        `).join('') : '<div style="padding:16px 12px;font-size:12px;color:var(--text-dim)">No project open</div>'}
      </div>
      
      <!-- GitHub Panel -->
      ${ideProject ? `
      <div style="border-top:1px solid var(--border);padding:10px 12px">
        <div style="font-size:10px;font-weight:700;color:var(--text-dim);text-transform:uppercase;margin-bottom:8px">GitHub</div>
        ${ideProject.githubRepo ? `<div style="font-size:11px;color:var(--text-dim);margin-bottom:6px"><i class="fab fa-github" style="margin-right:4px"></i>${escapeHtml(ideProject.githubRepo)}</div>` : ''}
        <button class="btn btn-outline btn-sm" style="width:100%;font-size:11px;justify-content:center" onclick="showGithubPushModal()">
          <i class="fas fa-upload"></i> Push to GitHub
        </button>
      </div>` : ''}
    </div>
    
    <!-- Editor Area -->
    <div style="flex:1;display:flex;flex-direction:column;overflow:hidden">
      <!-- Editor tabs -->
      <div style="display:flex;align-items:center;background:var(--surface);border-bottom:1px solid var(--border);height:36px;overflow-x:auto">
        ${ideActiveFile ? `
          <div style="display:flex;align-items:center;gap:6px;padding:0 14px;height:36px;border-right:1px solid var(--border);background:var(--surface-2);font-size:12px;color:var(--text);white-space:nowrap">
            <i class="${getLangIcon(ideActiveFile.language)}" style="color:${getLangColor(ideActiveFile.language)};font-size:11px"></i>
            ${escapeHtml(ideActiveFile.name)}
          </div>
        ` : '<div style="padding:0 14px;font-size:12px;color:var(--text-dim);height:36px;display:flex;align-items:center">No file open</div>'}
        <div style="flex:1"></div>
        <div style="padding:0 12px;display:flex;gap:6px;align-items:center">
          ${ideActiveFile ? `
            <select id="ide-lang" class="input-field" style="font-size:11px;width:auto" onchange="changeLang(this.value)">
              ${['javascript','typescript','python','html','css','json','sql','bash','shell','markdown','yaml','ruby','go','rust','java','php'].map(l=>`<option ${ideActiveFile?.language===l?'selected':''}>${l}</option>`).join('')}
            </select>
            <button class="btn btn-primary btn-sm" onclick="runCurrentFile()"><i class="fas fa-play"></i> Run</button>
            <button class="btn btn-outline btn-sm" onclick="saveCurrentFile()"><i class="fas fa-save"></i> Save</button>
          ` : ''}
        </div>
      </div>
      
      <!-- Code editor + terminal split -->
      <div style="flex:1;display:flex;flex-direction:column;overflow:hidden">
        <!-- Code textarea (Monaco-style) -->
        <div style="flex:1;overflow:hidden;position:relative">
          ${ideActiveFile ? `
            <div style="display:flex;height:100%">
              <!-- Line numbers -->
              <div id="ide-line-nums" style="background:#0d0d15;color:#3a3a52;font-family:monospace;font-size:13px;padding:12px 10px;text-align:right;user-select:none;overflow:hidden;min-width:44px;line-height:20px;border-right:1px solid #1a1a2e"></div>
              <!-- Editor -->
              <div style="flex:1;overflow:auto;background:#0d0d15">
                <textarea id="ide-editor" spellcheck="false" style="width:100%;height:100%;min-height:100%;background:#0d0d15;color:#e2e8f0;border:none;outline:none;font-family:'Fira Code','Cascadia Code',monospace;font-size:13px;line-height:20px;padding:12px 12px 12px 16px;resize:none;tab-size:2;"
                  oninput="onEditorInput(this)" onkeydown="editorKeyDown(event,this)"
                  placeholder="Start coding...">${escapeHtml(ideContent[ideActiveFile.id] ?? ideActiveFile.content)}</textarea>
              </div>
            </div>
          ` : `
            <div class="empty-state" style="height:100%">
              <i class="fas fa-file-code" style="font-size:48px;opacity:.2;margin-bottom:16px"></i>
              <div style="font-size:16px;font-weight:600;margin-bottom:8px">No file open</div>
              <div style="color:var(--text-dim);margin-bottom:20px">Select a file or create a new project</div>
              <button class="btn btn-primary" onclick="showNewProjectModal()"><i class="fas fa-folder-plus"></i> New Project</button>
            </div>
          `}
        </div>
        
        <!-- Terminal -->
        <div style="height:220px;border-top:2px solid var(--border);background:#0a0a12;display:flex;flex-direction:column;flex-shrink:0">
          <div style="display:flex;align-items:center;padding:6px 12px;border-bottom:1px solid #1a1a28;background:#0d0d18">
            <span style="font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em">Terminal</span>
            <div style="margin-left:auto;display:flex;gap:4px">
              <button class="btn btn-ghost" style="padding:2px 8px;font-size:11px" onclick="clearTerminal()"><i class="fas fa-trash" style="font-size:10px"></i></button>
            </div>
          </div>
          <div id="ide-terminal" style="flex:1;overflow-y:auto;padding:8px 12px;font-family:'Fira Code',monospace;font-size:12px;line-height:1.6"></div>
          <div style="display:flex;align-items:center;padding:4px 12px;border-top:1px solid #1a1a28">
            <span style="color:#22c55e;font-size:12px;font-family:monospace;margin-right:8px">❯</span>
            <input id="ide-term-input" class="ide-term-input" placeholder="Type a command or 'run'..." style="flex:1;background:none;border:none;outline:none;font-family:monospace;font-size:12px;color:#e2e8f0" onkeydown="termKeydown(event)" />
          </div>
        </div>
      </div>
    </div>
    
    <!-- Right sidebar: Integrations + Tools -->
    <div style="width:220px;border-left:1px solid var(--border);background:var(--surface);overflow-y:auto;flex-shrink:0">
      <div style="padding:10px 12px;border-bottom:1px solid var(--border)">
        <div style="font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px">FlowGraph Tools</div>
        <button class="btn btn-outline btn-sm" style="width:100%;justify-content:flex-start;font-size:11px;margin-bottom:6px" onclick="insertWorkflowSnippet()">
          <i class="fas fa-project-diagram" style="color:var(--primary-light)"></i> Insert Workflow Code
        </button>
        <button class="btn btn-outline btn-sm" style="width:100%;justify-content:flex-start;font-size:11px;margin-bottom:6px" onclick="insertNotionSnippet()">
          <i class="fas fa-book" style="color:#c4b5fd"></i> Notion API Snippet
        </button>
        <button class="btn btn-outline btn-sm" style="width:100%;justify-content:flex-start;font-size:11px;margin-bottom:6px" onclick="insertSlackSnippet()">
          <i class="fab fa-slack" style="color:#4A154B"></i> Slack API Snippet
        </button>
        <button class="btn btn-outline btn-sm" style="width:100%;justify-content:flex-start;font-size:11px" onclick="insertGHSnippet()">
          <i class="fab fa-github"></i> GitHub API Snippet
        </button>
      </div>
      
      <div style="padding:10px 12px">
        <div style="font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px">Languages</div>
        ${[['javascript','JS'],['typescript','TS'],['python','PY'],['html','HTML'],['css','CSS'],['sql','SQL'],['bash','BASH']].map(([l,label]) => `
          <div style="display:flex;align-items:center;gap:8px;padding:4px 4px;border-radius:4px;cursor:pointer;font-size:11px;color:var(--text-muted)" onclick="newFileWithLang('${l}')">
            <i class="${getLangIcon(l)}" style="color:${getLangColor(l)};font-size:11px;width:14px;text-align:center"></i>
            <span>${label}</span>
          </div>
        `).join('')}
      </div>
    </div>
  </div>`;
}

// IDE functions
function onEditorInput(el) {
  if (!ideActiveFile) return;
  ideContent[ideActiveFile.id] = el.value;
  updateLineNums(el);
}

function updateLineNums(el) {
  const lines = (el?.value || '').split('\n').length;
  const ln = document.getElementById('ide-line-nums');
  if (ln) ln.innerHTML = Array.from({length:lines},(_,i)=>i+1).join('<br>');
}

function editorKeyDown(e, el) {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = el.selectionStart, end = el.selectionEnd;
    el.value = el.value.slice(0, start) + '  ' + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + 2;
    if (ideActiveFile) ideContent[ideActiveFile.id] = el.value;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveCurrentFile(); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runCurrentFile(); }
}

function openFile(fileId) {
  if (!ideProject) return;
  const file = ideProject.files.find(f => f.id === fileId);
  if (!file) return;
  ideActiveFile = file;
  loadAndRenderPage();
}

async function saveCurrentFile() {
  if (!ideProject || !ideActiveFile) return;
  const content = document.getElementById('ide-editor')?.value;
  if (content !== undefined) ideContent[ideActiveFile.id] = content;
  const res = await api.json('PUT', `/api/code/projects/${ideProject.id}/files/${ideActiveFile.id}`, { content: ideContent[ideActiveFile.id] || ideActiveFile.content });
  if (res.error) showNotification(res.error, 'error');
  else { ideActiveFile.content = ideContent[ideActiveFile.id]; showNotification(`${ideActiveFile.name} saved`, 'success'); }
}

async function runCurrentFile() {
  const el = document.getElementById('ide-editor');
  if (!el || !ideActiveFile) return;
  const code = el.value || ideActiveFile.content;
  const lang = document.getElementById('ide-lang')?.value || ideActiveFile.language;
  
  addTermLine(`$ run ${ideActiveFile.name}`, 'cmd');
  addTermLine(`Executing ${lang}...`, 'info');
  
  const res = await api.json('POST', '/api/code/execute', { language: lang, code });
  if (res.error) addTermLine(`Error: ${res.error}`, 'error');
  else {
    (res.output || '').split('\n').forEach(line => addTermLine(line, 'output'));
    addTermLine(`✓ Done in ${res.duration}ms (exit ${res.exitCode})`, 'success');
  }
}

function changeLang(lang) {
  if (ideActiveFile) { ideActiveFile.language = lang; }
}

async function addNewFile() {
  if (!ideProject) return;
  const name = prompt('File name (e.g. utils.js):');
  if (!name) return;
  const res = await api.json('POST', `/api/code/projects/${ideProject.id}/files`, { name });
  if (res.error) { showNotification(res.error, 'error'); return; }
  ideProject.files.push(res);
  ideActiveFile = res;
  loadAndRenderPage();
}

async function deleteFile(fileId) {
  if (!ideProject) return;
  if (!confirm('Delete this file?')) return;
  await api.json('DELETE', `/api/code/projects/${ideProject.id}/files/${fileId}`);
  ideProject.files = ideProject.files.filter(f => f.id !== fileId);
  if (ideActiveFile?.id === fileId) ideActiveFile = ideProject.files[0] || null;
  loadAndRenderPage();
}

async function switchProject(id) {
  ideProject = await api.json('GET', `/api/code/projects/${id}`);
  ideActiveFile = ideProject.files?.[0] || null;
  loadAndRenderPage();
}

function showNewProjectModal() {
  const m = document.createElement('div');
  m.className = 'modal-overlay'; m.id = 'new-proj-modal';
  m.innerHTML = `<div class="modal fade-in">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
      <div style="font-size:16px;font-weight:700">New Project</div>
      <button class="btn btn-ghost btn-sm" onclick="this.closest('.modal-overlay').remove()">✕</button>
    </div>
    <div style="margin-bottom:12px"><label class="field-label">Project Name</label><input class="input-field" id="np-name" placeholder="my-awesome-project" /></div>
    <div style="margin-bottom:12px"><label class="field-label">Language</label>
      <select class="input-field" id="np-lang">
        <option>javascript</option><option>typescript</option><option>python</option><option>html</option><option>sql</option>
      </select>
    </div>
    <div style="margin-bottom:20px"><label class="field-label">Description</label><input class="input-field" id="np-desc" placeholder="Optional description" /></div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
      <button class="btn btn-primary" onclick="createProject()"><i class="fas fa-folder-plus"></i> Create Project</button>
    </div>
  </div>`;
  document.body.appendChild(m);
  document.getElementById('np-name').focus();
}

async function createProject() {
  const name = document.getElementById('np-name')?.value?.trim();
  if (!name) { showNotification('Name required', 'warning'); return; }
  const res = await api.json('POST', '/api/code/projects', { name, language: document.getElementById('np-lang')?.value || 'javascript', description: document.getElementById('np-desc')?.value });
  document.getElementById('new-proj-modal')?.remove();
  if (res.error) { showNotification(res.error, 'error'); return; }
  ideProject = res;
  ideActiveFile = res.files?.[0] || null;
  showNotification(`Project "${name}" created!`, 'success');
  loadAndRenderPage();
}

async function newFileWithLang(lang) {
  if (!ideProject) { showNewProjectModal(); return; }
  const ext = {javascript:'js',typescript:'ts',python:'py',html:'html',css:'css',json:'json',sql:'sql',bash:'sh',yaml:'yml',ruby:'rb',go:'go',rust:'rs'}[lang] || lang;
  const name = prompt(`New ${lang} file name:`) || `untitled.${ext}`;
  const res = await api.json('POST', `/api/code/projects/${ideProject.id}/files`, { name, language: lang });
  if (res.error) { showNotification(res.error, 'error'); return; }
  ideProject.files.push(res);
  ideActiveFile = res;
  loadAndRenderPage();
}

// Terminal
function addTermLine(text, type = 'output') {
  termOutput.push({ text, type, ts: new Date().toLocaleTimeString() });
  const term = document.getElementById('ide-terminal');
  if (!term) return;
  const colors = { cmd:'#818cf8', info:'#94a3b8', success:'#22c55e', error:'#ef4444', output:'#e2e8f0', warn:'#f59e0b' };
  const el = document.createElement('div');
  el.style.cssText = `color:${colors[type]||'#e2e8f0'};padding:1px 0`;
  el.textContent = text;
  term.appendChild(el);
  term.scrollTop = term.scrollHeight;
}

function clearTerminal() { termOutput = []; const t = document.getElementById('ide-terminal'); if(t) t.innerHTML = ''; }

async function termKeydown(e) {
  const input = document.getElementById('ide-term-input');
  if (!input) return;
  
  if (e.key === 'ArrowUp') { termHistIdx = Math.min(termHistIdx+1, termHistory.length-1); input.value = termHistory[termHistIdx] || ''; return; }
  if (e.key === 'ArrowDown') { termHistIdx = Math.max(termHistIdx-1, -1); input.value = termHistory[termHistIdx] || ''; return; }
  if (e.key !== 'Enter') return;
  
  const cmd = input.value.trim();
  if (!cmd) return;
  input.value = '';
  termHistory.unshift(cmd);
  termHistIdx = -1;
  addTermLine(`❯ ${cmd}`, 'cmd');
  await processTermCommand(cmd);
}

async function processTermCommand(cmd) {
  const parts = cmd.split(' ');
  const c = parts[0].toLowerCase();
  
  switch(c) {
    case 'run': {
      const fname = parts[1];
      const file = fname ? ideProject?.files.find(f => f.name === fname) : ideActiveFile;
      if (!file) { addTermLine(`File not found: ${fname || 'no file open'}`, 'error'); return; }
      addTermLine(`Running ${file.name} (${file.language})...`, 'info');
      const res = await api.json('POST', '/api/code/execute', { language: file.language, code: ideContent[file.id] || file.content });
      if (res.error) addTermLine(`Error: ${res.error}`, 'error');
      else { (res.output||'').split('\n').filter(Boolean).forEach(l => addTermLine(l, 'output')); addTermLine(`Exited in ${res.duration}ms`, 'success'); }
      break;
    }
    case 'ls': addTermLine((ideProject?.files||[]).map(f=>f.name).join('  ') || '(empty)', 'output'); break;
    case 'cat': {
      const f = ideProject?.files.find(f=>f.name===parts[1]);
      if (f) { (ideContent[f.id]||f.content).split('\n').slice(0,30).forEach(l=>addTermLine(l,'output')); } else addTermLine('File not found','error');
      break;
    }
    case 'clear': clearTerminal(); break;
    case 'help': ['Commands: run [file], ls, cat <file>, clear, push <repo>, workflows, templates'].forEach(l=>addTermLine(l,'info')); break;
    case 'push': {
      const repo = parts[1] || ideProject?.githubRepo;
      if (!repo) { addTermLine('Usage: push <username/repo>', 'warn'); return; }
      if (!ideProject) { addTermLine('No project open', 'error'); return; }
      addTermLine(`Pushing to ${repo}...`, 'info');
      const res = await api.json('POST', `/api/code/projects/${ideProject.id}/github/push`, { repo, message: parts.slice(2).join(' ') || 'Update from FlowGraph IDE' });
      if (res.error) addTermLine(`Error: ${res.error}`, 'error');
      else { addTermLine(`✓ Pushed ${res.filesCommitted||'?'} files to ${repo}`, 'success'); if(res.commitUrl) addTermLine(res.commitUrl, 'info'); }
      break;
    }
    case 'workflows': {
      const wfs = await api.json('GET', '/api/workflows');
      (wfs.workflows||[]).forEach(w => addTermLine(`  ${w.name} [${w.triggerType}] ${w.isActive?'●':'○'}`, 'output'));
      break;
    }
    case 'git': {
      if (parts[1] === 'push') { await processTermCommand(`push ${parts.slice(2).join(' ')}`); }
      else if (parts[1] === 'status') addTermLine('On branch main\nNothing to commit (working tree clean)', 'output');
      else if (parts[1] === 'log') addTermLine(`commit a1b2c3d\nAuthor: ${_state.user?.name}\nDate: ${new Date().toISOString()}\n\n    Update from FlowGraph IDE`, 'output');
      else addTermLine('git: ' + cmd.slice(4), 'info');
      break;
    }
    case 'node': case 'python': case 'python3': {
      if (parts.length > 1) {
        const file = ideProject?.files.find(f=>f.name===parts[1]);
        if (file) await processTermCommand(`run ${parts[1]}`);
        else addTermLine(`File not found: ${parts[1]}`, 'error');
      } else addTermLine(`${c} REPL (run files with: run <filename>)`, 'info');
      break;
    }
    case 'npm': case 'pip': {
      addTermLine(`${c} ${parts.slice(1).join(' ')} (simulated)`, 'info');
      if (parts[1] === 'install' || parts[1] === 'i') {
        const pkg = parts[2] || 'package';
        addTermLine(`Installing ${pkg}...`, 'info');
        setTimeout(() => addTermLine(`✓ added ${pkg} to dependencies`, 'success'), 500);
      }
      break;
    }
    default:
      if (cmd.startsWith('echo ')) addTermLine(cmd.slice(5).replace(/^['"]|['"]$/g,''), 'output');
      else addTermLine(`${c}: command not found. Type 'help' for commands.`, 'error');
  }
}

// IDE snippets
function insertWorkflowSnippet() {
  const snip = `// FlowGraph Workflow Integration
const FLOWGRAPH_API = 'https://your-app.pages.dev/api';
const TOKEN = process.env.FLOWGRAPH_TOKEN;

async function triggerWorkflow(workflowId, input) {
  const res = await fetch(\`\${FLOWGRAPH_API}/workflows/\${workflowId}/run\`, {
    method: 'POST',
    headers: { 'Authorization': \`Bearer \${TOKEN}\`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input)
  });
  return res.json();
}

// Usage
triggerWorkflow('wf_1', { data: 'your payload' }).then(console.log);
`;
  appendToEditor(snip);
}

function insertNotionSnippet() {
  const snip = `// Notion API Integration
const NOTION_TOKEN = process.env.NOTION_TOKEN;
const DATABASE_ID = 'your-database-id';

async function queryNotionDatabase(filter = {}) {
  const res = await fetch(\`https://api.notion.com/v1/databases/\${DATABASE_ID}/query\`, {
    method: 'POST',
    headers: {
      'Authorization': \`Bearer \${NOTION_TOKEN}\`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ filter })
  });
  const data = await res.json();
  return data.results;
}

queryNotionDatabase().then(pages => {
  pages.forEach(p => console.log(p.properties.Name?.title[0]?.plain_text));
});
`;
  appendToEditor(snip);
}

function insertSlackSnippet() {
  const snip = `// Slack Webhook Integration
const SLACK_WEBHOOK = process.env.SLACK_WEBHOOK_URL;

async function postToSlack(message, channel = '#general') {
  const res = await fetch(SLACK_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: message,
      channel,
      username: 'FlowGraph Bot',
      icon_emoji: ':robot_face:'
    })
  });
  return res.ok;
}

postToSlack('🚀 Deployment successful!', '#deployments');
`;
  appendToEditor(snip);
}

function insertGHSnippet() {
  const snip = `// GitHub API Integration
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const REPO = 'owner/repo';

async function createGitHubIssue(title, body, labels = []) {
  const res = await fetch(\`https://api.github.com/repos/\${REPO}/issues\`, {
    method: 'POST',
    headers: {
      'Authorization': \`token \${GITHUB_TOKEN}\`,
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ title, body, labels })
  });
  return res.json();
}

createGitHubIssue('Bug: Integration fails', 'Steps to reproduce...', ['bug']).then(issue => {
  console.log('Created issue:', issue.html_url);
});
`;
  appendToEditor(snip);
}

function appendToEditor(text) {
  const el = document.getElementById('ide-editor');
  if (!el) { showNotification('Open a file first', 'warning'); return; }
  el.value = el.value + '\n' + text;
  if (ideActiveFile) ideContent[ideActiveFile.id] = el.value;
  updateLineNums(el);
  showNotification('Snippet inserted!', 'success');
}

function showGithubPushModal() {
  const m = document.createElement('div');
  m.className = 'modal-overlay'; m.id = 'gh-push-modal';
  m.innerHTML = `<div class="modal fade-in">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
      <div style="font-size:16px;font-weight:700"><i class="fab fa-github" style="margin-right:8px"></i>Push to GitHub</div>
      <button class="btn btn-ghost btn-sm" onclick="this.closest('.modal-overlay').remove()">✕</button>
    </div>
    <div style="margin-bottom:12px">
      <label class="field-label">Repository (user/repo)</label>
      <input class="input-field" id="gh-repo" value="${escapeHtml(ideProject?.githubRepo||_state.user?.githubUsername+'/my-repo'||'username/repo')}" />
    </div>
    <div style="margin-bottom:12px">
      <label class="field-label">Branch</label>
      <input class="input-field" id="gh-branch" value="${escapeHtml(ideProject?.githubBranch||'main')}" />
    </div>
    <div style="margin-bottom:12px">
      <label class="field-label">Commit Message</label>
      <input class="input-field" id="gh-msg" value="Update from FlowGraph IDE" />
    </div>
    <div style="margin-bottom:16px">
      <label class="field-label">GitHub Token (optional - uses connected account)</label>
      <input class="input-field" id="gh-token" type="password" placeholder="ghp_xxxx (leave blank to use connected GitHub)" />
    </div>
    <div style="padding:10px;background:rgba(99,102,241,.05);border:1px solid rgba(99,102,241,.2);border-radius:8px;font-size:12px;color:var(--text-muted);margin-bottom:16px">
      <i class="fas fa-info-circle" style="color:var(--primary-light);margin-right:6px"></i>
      ${ideProject?.files?.length || 0} files will be pushed: ${(ideProject?.files||[]).map(f=>f.name).join(', ')}
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
      <button class="btn btn-primary" onclick="doPushGitHub()"><i class="fab fa-github"></i> Push Files</button>
    </div>
  </div>`;
  document.body.appendChild(m);
}

async function doPushGitHub() {
  const repo = document.getElementById('gh-repo')?.value?.trim();
  const branch = document.getElementById('gh-branch')?.value?.trim() || 'main';
  const message = document.getElementById('gh-msg')?.value?.trim() || 'Update from FlowGraph IDE';
  const token = document.getElementById('gh-token')?.value?.trim();
  document.getElementById('gh-push-modal')?.remove();
  
  addTermLine(`Pushing to ${repo}@${branch}...`, 'info');
  const res = await api.json('POST', `/api/code/projects/${ideProject.id}/github/push`, { repo, branch, message, token });
  if (res.error) { showNotification(res.error, 'error'); addTermLine(`Error: ${res.error}`, 'error'); return; }
  showNotification(`Pushed ${res.filesCommitted} files to ${repo}`, 'success');
  addTermLine(`✓ ${res.filesCommitted} files pushed to ${repo}/${branch}`, 'success');
  if (res.commitUrl) addTermLine(res.commitUrl, 'info');
  if (res.simulated) addTermLine('Note: Connect GitHub in Integrations for real push', 'warn');
}

// ============================================================
// SETTINGS
// ============================================================
async function renderSettings() {
  const user = _state.user || await api.json('GET', '/api/auth/me');
  
  return renderTopbar('Settings', 'Manage account, workspace & extensions') + `
  <div style="padding:20px;max-width:780px" class="fade-in">
    <div class="card" style="padding:22px;margin-bottom:16px">
      <div style="font-size:15px;font-weight:600;margin-bottom:18px">Profile</div>
      <div style="display:flex;gap:18px;margin-bottom:18px">
        <div class="avatar" style="width:60px;height:60px;font-size:20px;flex-shrink:0">${user?.avatar||'U'}</div>
        <div style="flex:1">
          <div style="margin-bottom:10px"><label class="field-label">Display Name</label><input class="input-field" id="s-name" value="${escapeHtml(user?.name||'')}" style="max-width:280px"/></div>
          <div><label class="field-label">Email</label><input class="input-field" value="${escapeHtml(user?.email||'')}" readonly style="max-width:280px;opacity:.7"/></div>
        </div>
      </div>
      <button class="btn btn-primary btn-sm" onclick="saveProfile()"><i class="fas fa-save"></i> Save Profile</button>
    </div>

    <div class="card" style="padding:22px;margin-bottom:16px">
      <div style="font-size:15px;font-weight:600;margin-bottom:18px">GitHub Integration</div>
      <div style="margin-bottom:12px">
        <label class="field-label">GitHub Username</label>
        <input class="input-field" id="s-github" value="${escapeHtml(user?.githubUsername||'')}" placeholder="your-username" style="max-width:280px"/>
      </div>
      <div style="margin-bottom:16px">
        <label class="field-label">Personal Access Token</label>
        <input class="input-field" id="s-gh-token" type="password" placeholder="ghp_xxxxxxxxxxxx (repo, issues scopes)" style="max-width:280px"/>
      </div>
      <button class="btn btn-outline btn-sm" onclick="saveGitHub()"><i class="fab fa-github"></i> Save GitHub Config</button>
    </div>

    <div class="card" style="padding:22px;margin-bottom:16px">
      <div style="font-size:15px;font-weight:600;margin-bottom:18px">Extensions</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div style="border:1px solid var(--border);border-radius:10px;padding:16px">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <i class="fab fa-chrome" style="font-size:28px;color:#4285F4"></i>
            <div><div style="font-weight:600;font-size:14px">Chrome Extension</div><div style="font-size:11px;color:var(--text-dim)">Manifest V3 · Context capture</div></div>
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">Capture page context, selected text, and form data directly from any webpage and trigger FlowGraph workflows.</div>
          <button class="btn btn-primary btn-sm" style="width:100%;justify-content:center" onclick="downloadExtension('chrome')"><i class="fas fa-download"></i> Download Extension</button>
        </div>
        <div style="border:1px solid var(--border);border-radius:10px;padding:16px">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <i class="fas fa-code" style="font-size:28px;color:#007ACC"></i>
            <div><div style="font-weight:600;font-size:14px">VS Code Extension</div><div style="font-size:11px;color:var(--text-dim)">Extension API · Git integration</div></div>
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">Trigger workflows from your editor, log git commits, and use FlowGraph templates directly inside VS Code.</div>
          <button class="btn btn-primary btn-sm" style="width:100%;justify-content:center" onclick="downloadExtension('vscode')"><i class="fas fa-download"></i> Download Extension</button>
        </div>
      </div>
      <div style="margin-top:12px;padding:12px;background:var(--surface-3);border-radius:8px;font-size:12px;color:var(--text-muted)">
        <i class="fas fa-key" style="color:var(--primary-light);margin-right:6px"></i>Extension token: <code id="ext-token-val">ext_${(user?.id||'').slice(0,8)}_••••••••</code>
        <button class="btn btn-ghost" style="padding:2px 8px;font-size:11px;margin-left:8px" onclick="copyExtToken()"><i class="fas fa-copy"></i></button>
      </div>
    </div>

    <div class="card" style="padding:22px;margin-bottom:16px">
      <div style="font-size:15px;font-weight:600;margin-bottom:18px">API Keys</div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
        <code style="flex:1;padding:10px 12px;background:var(--surface-3);border-radius:8px;font-size:12px;color:var(--text-dim);border:1px solid var(--border)">fg_prod_${(user?.id||'demo').slice(0,8)}••••••••••••••••••••••••••••••••</code>
        <button class="btn btn-outline btn-sm" onclick="showNotification('API key copied!','success')"><i class="fas fa-copy"></i> Copy</button>
      </div>
      <div style="font-size:11px;color:var(--text-dim)">Use this key to authenticate API calls from external apps.</div>
    </div>

    <div class="card" style="padding:22px">
      <div style="font-size:15px;font-weight:600;margin-bottom:16px">Subscription</div>
      <div style="padding:16px;background:var(--surface-3);border:1px solid rgba(99,102,241,.3);border-radius:10px;display:flex;justify-content:space-between;align-items:center">
        <div>
          <div style="font-size:17px;font-weight:700;margin-bottom:4px"><span class="gradient-text">${user?.plan||'Free'} Plan</span></div>
          <div style="font-size:12px;color:var(--text-muted)">${user?.plan==='Pro'?'Unlimited workflows · 10k runs/mo · Priority queue':'3 workflows · 50 runs/mo · Basic triggers'}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:20px;font-weight:700">${user?.plan==='Pro'?'$12':'$0'}<span style="font-size:12px;color:var(--text-dim)">/mo</span></div>
          ${user?.plan!=='Pro' ? `<button class="btn btn-primary btn-sm" onclick="showNotification('Opening checkout...','info')"><i class="fas fa-arrow-up"></i> Upgrade to Pro</button>` : `<button class="btn btn-outline btn-sm" onclick="showNotification('Opening billing portal...','info')">Manage Billing</button>`}
        </div>
      </div>
    </div>
  </div>`;
}

async function saveProfile() {
  const name = document.getElementById('s-name')?.value?.trim();
  if (!name) return;
  const res = await api.json('PUT', '/api/auth/me', { name });
  if (res.error) showNotification(res.error, 'error');
  else { setState({ user: { ..._state.user, name } }); showNotification('Profile updated!', 'success'); }
}

async function saveGitHub() {
  const githubUsername = document.getElementById('s-github')?.value?.trim();
  const githubToken = document.getElementById('s-gh-token')?.value?.trim();
  await api.json('PUT', '/api/auth/me', { githubUsername, githubToken });
  showNotification('GitHub config saved!', 'success');
}

function downloadExtension(type) {
  showNotification(`Preparing ${type === 'chrome' ? 'Chrome' : 'VS Code'} extension download...`, 'info');
  setTimeout(() => {
    const url = type === 'chrome' ? '/api/extensions/chrome' : '/api/extensions/vscode';
    showNotification(`Extension package ready! In production, this installs from the browser/IDE store.`, 'success');
  }, 1000);
}

function copyExtToken() {
  navigator.clipboard?.writeText(`ext_${_state.user?.id}_live_token`).catch(()=>{});
  showNotification('Extension token copied!', 'success');
}

// ============================================================
// MAIN RENDER LOOP
// ============================================================
async function loadAndRenderPage() {
  const container = document.getElementById('app');
  if (!container) return;
  
  if (!_state.token) {
    container.innerHTML = renderLogin();
    return;
  }
  
  if (!_state.user) {
    try {
      const me = await api.json('GET', '/api/auth/me');
      if (me.error) { setState({ token: null }); localStorage.removeItem('fg_token'); container.innerHTML = renderLogin(); return; }
      setState({ user: me, workspace: me.workspace });
    } catch { setState({ token: null }); localStorage.removeItem('fg_token'); container.innerHTML = renderLogin(); return; }
  }
  
  // Show loading spinner
  container.innerHTML = renderShell(`<div class="topbar"><div style="flex:1"></div></div><div style="display:flex;align-items:center;justify-content:center;height:60vh;color:var(--text-dim)"><i class="fas fa-spinner fa-spin" style="font-size:24px;margin-right:12px"></i>Loading...</div>`);
  
  let content = '';
  try {
    switch (_state.view) {
      case 'dashboard': content = await renderDashboard(); break;
      case 'workflows': content = await renderWorkflows(); break;
      case 'builder': content = await renderBuilder(); break;
      case 'runs': content = await renderRuns(); break;
      case 'run-detail': content = await renderRunDetail(); break;
      case 'integrations': content = await renderIntegrations(); break;
      case 'templates': content = await renderTemplates(); break;
      case 'ide': content = await renderIDE(); break;
      case 'settings': content = await renderSettings(); break;
      default: content = await renderDashboard();
    }
  } catch (e) {
    console.error('Render error:', e);
    content = `<div style="padding:40px;color:var(--danger)"><i class="fas fa-exclamation-triangle" style="margin-right:8px"></i>${e.message}</div>`;
  }
  
  container.innerHTML = renderShell(content);
  
  // Post-render setup
  updateSSEIndicator(_state.sseConnected);
  if (_state.view === 'builder') setTimeout(() => refreshCanvas(), 50);
  if (_state.view === 'ide') {
    setTimeout(() => {
      const el = document.getElementById('ide-editor');
      if (el) updateLineNums(el);
      // Re-populate terminal
      const term = document.getElementById('ide-terminal');
      if (term && termOutput.length === 0) {
        addTermLine('FlowGraph IDE Terminal v1.0', 'success');
        addTermLine(`Type 'help' for commands. 'run' to execute current file.`, 'info');
      }
    }, 50);
  }
}

function renderApp() { loadAndRenderPage(); }

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (!_state.token || _state.view === 'login') return;
  if ((e.metaKey||e.ctrlKey) && e.key === 'n') { e.preventDefault(); navigate('workflows'); }
  if ((e.metaKey||e.ctrlKey) && e.key === 's') { if (_state.view === 'builder') { e.preventDefault(); bldSave(); } }
  if ((e.metaKey||e.ctrlKey) && e.key === 'r') { if (_state.view === 'builder') { e.preventDefault(); bldRun(); } }
  if (e.key === 'Escape') { if (_state.view === 'builder' && selNode) { selNode = null; refreshCanvas(); } }
});

// Auto-refresh dashboard stats
setInterval(() => {
  if (_state.view === 'dashboard' && _state.token) loadAndRenderPage();
}, 60000);

// Init
if (_state.token) {
  loadAndRenderPage().then(() => connectSSE());
} else {
  document.getElementById('app').innerHTML = renderLogin();
}
