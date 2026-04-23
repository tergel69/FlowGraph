// ============================================================
// FlowGraph — In-Memory Database (production: PostgreSQL + Prisma)
// ============================================================

import { hashPassword, verifyPassword, generateToken, generateId } from './crypto'

// ---- Types ----
export interface User {
  id: string
  email: string
  name: string
  passwordHash: string
  avatar: string
  plan: 'FREE' | 'PRO' | 'BUSINESS'
  createdAt: string
  updatedAt: string
  workspaceId: string
  githubToken?: string
  githubUsername?: string
  extensionToken: string
}

export interface Workspace {
  id: string
  name: string
  ownerId: string
  createdAt: string
}

export interface WorkflowNode {
  id: string
  type: 'trigger' | 'action' | 'condition' | 'transform' | 'delay' | 'loop'
  position: { x: number; y: number }
  data: Record<string, any>
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  label?: string
  condition?: string
}

export interface Workflow {
  id: string
  name: string
  description?: string
  workspaceId: string
  userId: string
  triggerType: 'SCHEDULE' | 'WEBHOOK' | 'MANUAL' | 'EXTENSION_BROWSER' | 'EXTENSION_VSCODE' | 'API'
  isActive: boolean
  version: number
  graph: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }
  createdAt: string
  updatedAt: string
  lastRunAt?: string
  runCount: number
  successCount: number
}

export interface RunStep {
  id: string
  runId: string
  nodeId: string
  nodeName: string
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED'
  startedAt: string
  completedAt?: string
  input: any
  output: any
  error?: string
  duration?: number
  logs: { level: string; message: string; timestamp: string }[]
}

export interface Run {
  id: string
  workflowId: string
  workflowName: string
  userId: string
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
  startedAt: string
  completedAt?: string
  duration?: number
  input: any
  output: any
  steps: RunStep[]
  trigger: string
  error?: string
}

export interface Credential {
  id: string
  userId: string
  service: string
  displayName: string
  status: 'connected' | 'expired' | 'error'
  scopes: string[]
  expiresAt?: string
  lastUsed?: string
  encryptedToken: string
  metadata?: Record<string, any>
}

export interface CodeFile {
  id: string
  userId: string
  workspaceId: string
  name: string
  path: string
  language: string
  content: string
  createdAt: string
  updatedAt: string
  size: number
}

export interface Template {
  id: string
  name: string
  description: string
  category: string
  uses: number
  rating: number
  author: string
  tags: string[]
  triggerType: string
  preview: string
  graph: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }
  code?: string
}

// ---- In-Memory Store ----
class Database {
  users: Map<string, User> = new Map()
  workspaces: Map<string, Workspace> = new Map()
  workflows: Map<string, Workflow> = new Map()
  runs: Map<string, Run> = new Map()
  credentials: Map<string, Credential> = new Map()
  codeFiles: Map<string, CodeFile> = new Map()
  sessions: Map<string, { userId: string; expiresAt: number }> = new Map()
  sseClients: Map<string, { controller: ReadableStreamDefaultController; userId: string }> = new Map()

  seedReady: Promise<void> | null = null
  seeded = false

  constructor() {
    // Don't call async seed in constructor — CF Workers restricts global async I/O
    // Seeding is deferred to the first request via ensureSeeded()
  }

  async ensureSeeded() {
    if (this.seeded) return
    if (this.seedReady) { await this.seedReady; return }
    this.seedReady = this.seed()
    await this.seedReady
    this.seeded = true
  }

  async seed() {
    // Demo user
    const wsId = 'ws_demo'
    const userId = 'user_demo'
    const extToken = 'ext_demo_abc123xyz'

    this.workspaces.set(wsId, {
      id: wsId,
      name: "Demo Workspace",
      ownerId: userId,
      createdAt: new Date(Date.now() - 86400000 * 30).toISOString()
    })

    const pwHash = await hashPassword('demo123')
    this.users.set(userId, {
      id: userId,
      email: 'demo@flowgraph.io',
      name: 'Alex Johnson',
      passwordHash: pwHash,
      avatar: 'AJ',
      plan: 'PRO',
      workspaceId: wsId,
      extensionToken: extToken,
      createdAt: new Date(Date.now() - 86400000 * 30).toISOString(),
      updatedAt: new Date().toISOString()
    })

    // Demo workflows
    const wf1: Workflow = {
      id: 'wf_1', name: 'Notion → Slack Digest', description: 'Fetch Notion pages and send daily digest to Slack',
      workspaceId: wsId, userId, triggerType: 'SCHEDULE', isActive: true, version: 3,
      runCount: 89, successCount: 87,
      createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
      updatedAt: new Date(Date.now() - 3600000).toISOString(),
      lastRunAt: new Date(Date.now() - 3600000).toISOString(),
      graph: {
        nodes: [
          { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Schedule', subType: 'cron', cron: '0 9 * * 1-5', description: 'Weekdays at 9am' } },
          { id: 'n2', type: 'action', position: { x: 320, y: 200 }, data: { label: 'Fetch Notion Pages', service: 'notion', action: 'query_database', config: { database_id: 'db_abc123' } } },
          { id: 'n3', type: 'transform', position: { x: 560, y: 200 }, data: { label: 'Format Digest', transformType: 'template', config: { template: '{{title}} — {{status}}' } } },
          { id: 'n4', type: 'action', position: { x: 800, y: 200 }, data: { label: 'Post to Slack', service: 'slack', action: 'post_message', config: { channel: '#updates' } } },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
          { id: 'e3', source: 'n3', target: 'n4' },
        ]
      }
    }

    const wf2: Workflow = {
      id: 'wf_2', name: 'GitHub PR → Linear Issue', description: 'Auto-create Linear issues when PRs are opened',
      workspaceId: wsId, userId, triggerType: 'WEBHOOK', isActive: true, version: 1,
      runCount: 156, successCount: 143,
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      updatedAt: new Date(Date.now() - 7200000).toISOString(),
      lastRunAt: new Date(Date.now() - 7200000).toISOString(),
      graph: {
        nodes: [
          { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'GitHub Webhook', subType: 'webhook', event: 'pull_request' } },
          { id: 'n2', type: 'condition', position: { x: 320, y: 200 }, data: { label: 'Is PR Opened?', field: 'action', operator: 'equals', value: 'opened' } },
          { id: 'n3', type: 'action', position: { x: 560, y: 120 }, data: { label: 'Create Linear Issue', service: 'linear', action: 'create_issue' } },
          { id: 'n4', type: 'action', position: { x: 560, y: 300 }, data: { label: 'Add Label', service: 'github', action: 'add_label', config: { label: 'in-review' } } },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3', label: 'true' },
          { id: 'e3', source: 'n2', target: 'n4', label: 'false' },
        ]
      }
    }

    const wf3: Workflow = {
      id: 'wf_3', name: 'HTTP Webhook Processor', description: 'Process incoming webhooks and store to database',
      workspaceId: wsId, userId, triggerType: 'WEBHOOK', isActive: true, version: 1,
      runCount: 12, successCount: 12,
      createdAt: new Date(Date.now() - 86400000).toISOString(),
      updatedAt: new Date(Date.now() - 1800000).toISOString(),
      graph: {
        nodes: [
          { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Webhook', subType: 'webhook' } },
          { id: 'n2', type: 'transform', position: { x: 320, y: 200 }, data: { label: 'Parse Body', transformType: 'json_parse' } },
          { id: 'n3', type: 'action', position: { x: 560, y: 200 }, data: { label: 'HTTP POST', service: 'http', action: 'post', config: { url: 'https://api.example.com/store' } } },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
        ]
      }
    }

    this.workflows.set(wf1.id, wf1)
    this.workflows.set(wf2.id, wf2)
    this.workflows.set(wf3.id, wf3)

    // Demo runs
    const makeRun = (id: string, wfId: string, wfName: string, status: Run['status'], hoursAgo: number): Run => {
      const start = new Date(Date.now() - hoursAgo * 3600000)
      const end = status !== 'RUNNING' ? new Date(start.getTime() + 60000) : undefined
      return {
        id, workflowId: wfId, workflowName: wfName, userId,
        status, startedAt: start.toISOString(),
        completedAt: end?.toISOString(),
        duration: end ? 60000 : undefined,
        input: { triggered_by: 'schedule', timestamp: start.toISOString() },
        output: status === 'COMPLETED' ? { messages_sent: 3, pages: 5 } : null,
        trigger: 'schedule',
        steps: [
          {
            id: `${id}_s1`, runId: id, nodeId: 'n1', nodeName: 'Schedule Trigger',
            status: 'COMPLETED', startedAt: start.toISOString(),
            completedAt: new Date(start.getTime() + 500).toISOString(),
            input: {}, output: { triggered: true }, duration: 500,
            logs: [{ level: 'info', message: 'Trigger fired', timestamp: start.toISOString() }]
          },
          {
            id: `${id}_s2`, runId: id, nodeId: 'n2', nodeName: 'Fetch Notion Pages',
            status: status === 'FAILED' ? 'FAILED' : 'COMPLETED',
            startedAt: new Date(start.getTime() + 500).toISOString(),
            completedAt: status === 'RUNNING' ? undefined : new Date(start.getTime() + 15000).toISOString(),
            input: { database_id: 'db_abc123' },
            output: status === 'FAILED' ? null : { pages: [{ title: 'Q4 Planning', status: 'In Progress' }] },
            error: status === 'FAILED' ? 'Notion API rate limit exceeded' : undefined,
            duration: 14500,
            logs: [
              { level: 'info', message: 'Querying Notion database db_abc123', timestamp: new Date(start.getTime() + 500).toISOString() },
              { level: status === 'FAILED' ? 'error' : 'success', message: status === 'FAILED' ? 'Rate limit exceeded (429)' : 'Retrieved 5 pages successfully', timestamp: new Date(start.getTime() + 14000).toISOString() }
            ]
          }
        ]
      }
    }

    const runs = [
      makeRun('run_1', 'wf_1', 'Notion → Slack Digest', 'COMPLETED', 1),
      makeRun('run_2', 'wf_1', 'Notion → Slack Digest', 'FAILED', 3),
      makeRun('run_3', 'wf_1', 'Notion → Slack Digest', 'COMPLETED', 6),
      makeRun('run_4', 'wf_2', 'GitHub PR → Linear Issue', 'COMPLETED', 2),
      makeRun('run_5', 'wf_2', 'GitHub PR → Linear Issue', 'RUNNING', 0.1),
      makeRun('run_6', 'wf_3', 'HTTP Webhook Processor', 'COMPLETED', 0.5),
    ]
    runs.forEach(r => this.runs.set(r.id, r))

    // Credentials
    const creds: Credential[] = [
      { id: 'cred_1', userId, service: 'notion', displayName: 'Notion Workspace', status: 'connected', scopes: ['read_content', 'update_content'], expiresAt: new Date(Date.now() + 86400000 * 30).toISOString(), lastUsed: new Date(Date.now() - 3600000).toISOString(), encryptedToken: 'enc_notion_token' },
      { id: 'cred_2', userId, service: 'google', displayName: 'Google Account', status: 'connected', scopes: ['drive.readonly', 'gmail.send'], expiresAt: new Date(Date.now() + 86400000 * 7).toISOString(), lastUsed: new Date(Date.now() - 86400000).toISOString(), encryptedToken: 'enc_google_token' },
      { id: 'cred_3', userId, service: 'github', displayName: 'GitHub Personal', status: 'connected', scopes: ['repo', 'write:issues'], lastUsed: new Date(Date.now() - 7200000).toISOString(), encryptedToken: 'enc_github_token' },
      { id: 'cred_4', userId, service: 'slack', displayName: 'Slack Workspace', status: 'expired', scopes: ['chat:write', 'channels:read'], expiresAt: new Date(Date.now() - 86400000).toISOString(), lastUsed: new Date(Date.now() - 172800000).toISOString(), encryptedToken: 'enc_slack_token' },
    ]
    creds.forEach(c => this.credentials.set(c.id, c))

    // Code files
    const files: CodeFile[] = [
      {
        id: 'file_1', userId, workspaceId: wsId, name: 'main.py', path: '/main.py', language: 'python',
        content: `# FlowGraph Python Script
import json
import requests

def process_webhook(payload):
    """Process incoming webhook data"""
    data = json.loads(payload)
    
    # Extract relevant fields
    event_type = data.get('event', 'unknown')
    timestamp = data.get('timestamp', '')
    
    print(f"Processing {event_type} event at {timestamp}")
    
    # Send to downstream service
    response = requests.post(
        'https://api.example.com/process',
        json={'type': event_type, 'data': data}
    )
    
    return response.json()

if __name__ == '__main__':
    result = process_webhook('{"event": "test", "timestamp": "2024-01-01"}')
    print(result)
`,
        createdAt: new Date(Date.now() - 86400000).toISOString(),
        updatedAt: new Date(Date.now() - 3600000).toISOString(),
        size: 512
      },
      {
        id: 'file_2', userId, workspaceId: wsId, name: 'workflow.js', path: '/workflow.js', language: 'javascript',
        content: `// FlowGraph Workflow Script
const axios = require('axios');

async function runWorkflow(input) {
  console.log('Starting workflow with input:', JSON.stringify(input, null, 2));
  
  // Step 1: Fetch data from Notion
  const notionData = await fetchNotionPages(input.databaseId);
  console.log(\`Fetched \${notionData.length} pages from Notion\`);
  
  // Step 2: Transform data
  const formatted = notionData.map(page => ({
    title: page.properties.Name?.title?.[0]?.plain_text || 'Untitled',
    status: page.properties.Status?.select?.name || 'Unknown',
    url: page.url
  }));
  
  // Step 3: Post to Slack
  const message = formatted
    .map(p => \`• *\${p.title}* — \${p.status}\`)
    .join('\\n');
    
  await postToSlack(input.channel, message);
  
  return { success: true, processed: formatted.length };
}

async function fetchNotionPages(databaseId) {
  // Mock implementation
  return [
    { properties: { Name: { title: [{ plain_text: 'Q4 Planning' }] }, Status: { select: { name: 'In Progress' } } }, url: 'https://notion.so/...' },
    { properties: { Name: { title: [{ plain_text: 'Product Roadmap' }] }, Status: { select: { name: 'Done' } } }, url: 'https://notion.so/...' }
  ];
}

async function postToSlack(channel, message) {
  console.log(\`Posting to \${channel}:\`, message);
  // In production: use Slack API
  return { ok: true };
}

runWorkflow({ databaseId: 'db_123', channel: '#updates' })
  .then(result => console.log('Result:', result))
  .catch(err => console.error('Error:', err));
`,
        createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        updatedAt: new Date(Date.now() - 7200000).toISOString(),
        size: 1024
      },
      {
        id: 'file_3', userId, workspaceId: wsId, name: 'transform.ts', path: '/transform.ts', language: 'typescript',
        content: `// FlowGraph TypeScript Transform
interface NotionPage {
  id: string;
  properties: {
    Name: { title: Array<{ plain_text: string }> };
    Status: { select: { name: string } };
    Priority: { select: { name: string } };
  };
  url: string;
  created_time: string;
}

interface SlackMessage {
  channel: string;
  text: string;
  blocks?: any[];
}

function transformNotionToSlack(pages: NotionPage[]): SlackMessage {
  const items = pages.map(page => {
    const title = page.properties.Name.title[0]?.plain_text || 'Untitled';
    const status = page.properties.Status.select?.name || 'No Status';
    const priority = page.properties.Priority.select?.name || 'None';
    
    return \`• *\${title}* [\${status}] — Priority: \${priority}\`;
  });
  
  return {
    channel: '#daily-digest',
    text: \`Daily Notion Digest (\${pages.length} items)\`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: '📋 Daily Notion Digest' }
      },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: items.join('\\n') }
      }
    ]
  };
}

export { transformNotionToSlack, NotionPage, SlackMessage };
`,
        createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
        updatedAt: new Date(Date.now() - 86400000).toISOString(),
        size: 768
      },
      {
        id: 'file_4', userId, workspaceId: wsId, name: 'schema.sql', path: '/schema.sql', language: 'sql',
        content: `-- FlowGraph Database Schema
-- Run in PostgreSQL

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  plan TEXT DEFAULT 'FREE',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  workspace_id TEXT REFERENCES workspaces(id),
  user_id TEXT REFERENCES users(id),
  trigger_type TEXT NOT NULL,
  is_active BOOLEAN DEFAULT true,
  version INTEGER DEFAULT 1,
  graph JSONB NOT NULL DEFAULT '{"nodes":[],"edges":[]}',
  run_count INTEGER DEFAULT 0,
  success_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  last_run_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT REFERENCES workflows(id),
  user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'PENDING',
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration INTEGER,
  input JSONB,
  output JSONB,
  error TEXT,
  trigger TEXT
);

CREATE TABLE IF NOT EXISTS run_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES runs(id),
  node_id TEXT NOT NULL,
  node_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  input JSONB,
  output JSONB,
  error TEXT,
  duration INTEGER,
  logs JSONB DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  service TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT DEFAULT 'connected',
  scopes TEXT[],
  encrypted_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  last_used TIMESTAMPTZ
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_workflows_user ON workflows(user_id);
CREATE INDEX IF NOT EXISTS idx_runs_workflow ON runs(workflow_id);
CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id);
CREATE INDEX IF NOT EXISTS idx_credentials_user ON credentials(user_id);
`,
        createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
        updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        size: 1536
      }
    ]
    files.forEach(f => this.codeFiles.set(f.id, f))
  }

  // ---- User Methods ----
  async createUser(email: string, name: string, password: string): Promise<User | null> {
    await this.ensureSeeded()
    const existing = Array.from(this.users.values()).find(u => u.email === email)
    if (existing) return null

    const wsId = generateId('ws')
    const userId = generateId('user')
    const ws: Workspace = { id: wsId, name: `${name}'s Workspace`, ownerId: userId, createdAt: new Date().toISOString() }
    this.workspaces.set(wsId, ws)

    const user: User = {
      id: userId, email, name, avatar: name.slice(0, 2).toUpperCase(),
      passwordHash: await hashPassword(password),
      plan: 'FREE', workspaceId: wsId,
      extensionToken: generateId('ext'),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }
    this.users.set(userId, user)
    return user
  }

  async loginUser(email: string, password: string): Promise<User | null> {
    await this.ensureSeeded()
    const user = Array.from(this.users.values()).find(u => u.email === email)
    if (!user) return null
    const valid = await verifyPassword(password, user.passwordHash)
    return valid ? user : null
  }

  createSession(userId: string): string {
    const token = generateToken()
    this.sessions.set(token, { userId, expiresAt: Date.now() + 7 * 24 * 3600 * 1000 })
    return token
  }

  getSession(token: string): string | null {
    const session = this.sessions.get(token)
    if (!session || session.expiresAt < Date.now()) return null
    return session.userId
  }

  deleteSession(token: string) {
    this.sessions.delete(token)
  }

  // ---- Workflow Methods ----
  getUserWorkflows(userId: string): Workflow[] {
    return Array.from(this.workflows.values()).filter(w => w.userId === userId)
  }

  getWorkflow(id: string, userId: string): Workflow | null {
    const wf = this.workflows.get(id)
    return wf && wf.userId === userId ? wf : null
  }

  createWorkflow(data: Partial<Workflow>, userId: string, workspaceId: string): Workflow {
    const wf: Workflow = {
      id: generateId('wf'), name: data.name || 'Untitled Workflow',
      description: data.description, workspaceId, userId,
      triggerType: data.triggerType || 'MANUAL', isActive: false,
      version: 1, graph: data.graph || { nodes: [], edges: [] },
      runCount: 0, successCount: 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }
    this.workflows.set(wf.id, wf)
    return wf
  }

  updateWorkflow(id: string, data: Partial<Workflow>, userId: string): Workflow | null {
    const wf = this.getWorkflow(id, userId)
    if (!wf) return null
    const updated = { ...wf, ...data, updatedAt: new Date().toISOString(), version: wf.version + 1 }
    this.workflows.set(id, updated)
    return updated
  }

  deleteWorkflow(id: string, userId: string): boolean {
    const wf = this.getWorkflow(id, userId)
    if (!wf) return false
    this.workflows.delete(id)
    return true
  }

  // ---- Run Methods ----
  getUserRuns(userId: string, workflowId?: string): Run[] {
    let runs = Array.from(this.runs.values()).filter(r => r.userId === userId)
    if (workflowId) runs = runs.filter(r => r.workflowId === workflowId)
    return runs.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
  }

  getRun(id: string, userId: string): Run | null {
    const run = this.runs.get(id)
    return run && run.userId === userId ? run : null
  }

  createRun(workflowId: string, userId: string, input: any, trigger: string): Run {
    const wf = this.workflows.get(workflowId)
    const run: Run = {
      id: generateId('run'), workflowId, workflowName: wf?.name || 'Unknown',
      userId, status: 'PENDING', startedAt: new Date().toISOString(),
      input, output: null, trigger,
      steps: wf?.graph.nodes.map((n, i) => ({
        id: generateId('step'), runId: '', nodeId: n.id, nodeName: n.data.label || n.type,
        status: 'PENDING', startedAt: new Date().toISOString(),
        input: {}, output: null, logs: []
      })) || []
    }
    run.steps.forEach(s => { s.runId = run.id })
    this.runs.set(run.id, run)
    return run
  }

  // ---- Code File Methods ----
  getUserFiles(userId: string): CodeFile[] {
    return Array.from(this.codeFiles.values()).filter(f => f.userId === userId)
  }

  getFile(id: string, userId: string): CodeFile | null {
    const f = this.codeFiles.get(id)
    return f && f.userId === userId ? f : null
  }

  createFile(data: Partial<CodeFile>, userId: string, workspaceId: string): CodeFile {
    const f: CodeFile = {
      id: generateId('file'), userId, workspaceId,
      name: data.name || 'untitled.txt', path: data.path || `/${data.name}`,
      language: data.language || 'plaintext',
      content: data.content || '',
      size: (data.content || '').length,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }
    this.codeFiles.set(f.id, f)
    return f
  }

  updateFile(id: string, data: Partial<CodeFile>, userId: string): CodeFile | null {
    const f = this.getFile(id, userId)
    if (!f) return null
    const updated = { ...f, ...data, updatedAt: new Date().toISOString(), size: (data.content || f.content).length }
    this.codeFiles.set(id, updated)
    return updated
  }

  deleteFile(id: string, userId: string): boolean {
    const f = this.getFile(id, userId)
    if (!f) return false
    this.codeFiles.delete(id)
    return true
  }

  // ---- SSE Methods ----
  addSSEClient(id: string, controller: ReadableStreamDefaultController, userId: string) {
    this.sseClients.set(id, { controller, userId })
  }

  removeSSEClient(id: string) {
    this.sseClients.delete(id)
  }

  broadcastToUser(userId: string, event: string, data: any) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    this.sseClients.forEach(client => {
      if (client.userId === userId) {
        try { client.controller.enqueue(new TextEncoder().encode(msg)) } catch {}
      }
    })
  }
}

export const db = new Database()
