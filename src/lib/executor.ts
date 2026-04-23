// ============================================================
// FlowGraph — Workflow Execution Engine
// ============================================================

import { db, Run, RunStep, Workflow } from './db'

export async function executeWorkflow(workflowId: string, userId: string, input: any = {}, trigger = 'manual'): Promise<Run> {
  const wf = db.workflows.get(workflowId)
  if (!wf) throw new Error('Workflow not found')

  // Create run record
  const run = db.createRun(workflowId, userId, input, trigger)
  run.status = 'RUNNING'
  db.runs.set(run.id, run)

  // Notify clients
  db.broadcastToUser(userId, 'run:started', { runId: run.id, workflowId, workflowName: wf.name })

  // Execute asynchronously (simulate steps)
  simulateExecution(run, wf, userId).catch(console.error)

  return run
}

async function simulateExecution(run: Run, wf: Workflow, userId: string) {
  const nodes = wf.graph.nodes
  const totalDuration = 1000 + nodes.length * 1500

  try {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      const step = run.steps[i]
      if (!step) continue

      // Mark step running
      step.status = 'RUNNING'
      step.startedAt = new Date().toISOString()
      step.logs.push({ level: 'info', message: `Starting ${node.data.label || node.type}...`, timestamp: new Date().toISOString() })
      db.runs.set(run.id, run)
      db.broadcastToUser(userId, 'step:running', { runId: run.id, stepId: step.id, nodeId: node.id })

      // Simulate work
      const stepDuration = 500 + Math.random() * 2000
      await sleep(stepDuration)

      // Simulate occasional failures (10% chance for action nodes)
      const shouldFail = node.type === 'action' && Math.random() < 0.1
      if (shouldFail) {
        step.status = 'FAILED'
        step.completedAt = new Date().toISOString()
        step.duration = stepDuration
        step.error = getRandomError(node)
        step.logs.push({ level: 'error', message: step.error, timestamp: new Date().toISOString() })
        db.runs.set(run.id, run)

        run.status = 'FAILED'
        run.completedAt = new Date().toISOString()
        run.duration = Date.now() - new Date(run.startedAt).getTime()
        run.error = step.error
        db.runs.set(run.id, run)
        db.broadcastToUser(userId, 'run:failed', { runId: run.id, error: step.error })

        // Update workflow stats
        const wfRecord = db.workflows.get(wf.id)
        if (wfRecord) { wfRecord.runCount++; db.workflows.set(wf.id, wfRecord) }
        return
      }

      // Success
      step.status = 'COMPLETED'
      step.completedAt = new Date().toISOString()
      step.duration = stepDuration
      step.output = generateStepOutput(node, i)
      step.logs.push({ level: 'success', message: `${node.data.label || node.type} completed successfully`, timestamp: new Date().toISOString() })
      if (node.data.service) {
        step.logs.push({ level: 'info', message: `API call to ${node.data.service} returned 200 OK`, timestamp: new Date().toISOString() })
      }
      db.runs.set(run.id, run)
      db.broadcastToUser(userId, 'step:completed', { runId: run.id, stepId: step.id, output: step.output })
    }

    // All steps completed
    run.status = 'COMPLETED'
    run.completedAt = new Date().toISOString()
    run.duration = Date.now() - new Date(run.startedAt).getTime()
    run.output = { success: true, steps_completed: nodes.length, timestamp: new Date().toISOString() }
    db.runs.set(run.id, run)
    db.broadcastToUser(userId, 'run:completed', { runId: run.id, duration: run.duration, output: run.output })

    // Update workflow stats
    const wfRecord = db.workflows.get(wf.id)
    if (wfRecord) {
      wfRecord.runCount++
      wfRecord.successCount++
      wfRecord.lastRunAt = new Date().toISOString()
      db.workflows.set(wf.id, wfRecord)
    }
  } catch (err: any) {
    run.status = 'FAILED'
    run.completedAt = new Date().toISOString()
    run.error = err.message
    db.runs.set(run.id, run)
    db.broadcastToUser(userId, 'run:failed', { runId: run.id, error: err.message })
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function getRandomError(node: any): string {
  const errors = [
    `${node.data.service || 'API'} rate limit exceeded (429)`,
    `Connection timeout after 30s`,
    `Invalid API key for ${node.data.service || 'service'}`,
    `Resource not found (404)`,
    `Internal server error (500)`,
  ]
  return errors[Math.floor(Math.random() * errors.length)]
}

function generateStepOutput(node: any, index: number): any {
  switch (node.type) {
    case 'trigger':
      return { triggered: true, timestamp: new Date().toISOString(), source: node.data.subType || 'manual' }
    case 'action':
      if (node.data.service === 'notion') return { pages: [{ id: 'pg_1', title: 'Q4 Planning', status: 'In Progress' }, { id: 'pg_2', title: 'Product Roadmap', status: 'Done' }], total: 2 }
      if (node.data.service === 'slack') return { ok: true, ts: Date.now().toString(), channel: node.data.config?.channel || '#general' }
      if (node.data.service === 'github') return { id: Math.floor(Math.random() * 9999), number: Math.floor(Math.random() * 100), state: 'open' }
      if (node.data.service === 'http') return { status: 200, data: { success: true }, headers: { 'content-type': 'application/json' } }
      return { success: true, data: {} }
    case 'transform':
      return { result: 'Q4 Planning — In Progress\nProduct Roadmap — Done', items: 2 }
    case 'condition':
      return { result: true, matched: 'opened', evaluated: `action === "opened"` }
    case 'delay':
      return { delayed_ms: node.data.config?.ms || 1000, timestamp: new Date().toISOString() }
    default:
      return { success: true }
  }
}

// ---- Code Runner (simulated multi-language) ----
export async function runCode(language: string, code: string, input?: any): Promise<{ output: string; error?: string; duration: number; exitCode: number }> {
  const start = Date.now()
  await sleep(500 + Math.random() * 1000)

  try {
    const output = simulateCodeExecution(language, code, input)
    return { output, duration: Date.now() - start, exitCode: 0 }
  } catch (err: any) {
    return { output: '', error: err.message, duration: Date.now() - start, exitCode: 1 }
  }
}

function simulateCodeExecution(language: string, code: string, input?: any): string {
  const lines = code.split('\n').filter(l => l.trim())
  const outputs: string[] = []

  // Simulate print/console.log statements
  lines.forEach(line => {
    const trimmed = line.trim()
    // Python print
    if (trimmed.startsWith('print(') && trimmed.endsWith(')')) {
      const content = trimmed.slice(6, -1)
      const cleaned = content.replace(/f?["'`](.*)["'`]/, '$1')
        .replace(/\{[^}]+\}/g, '[value]')
      outputs.push(cleaned)
    }
    // JS console.log
    if (trimmed.startsWith('console.log(') && trimmed.endsWith(')')) {
      const content = trimmed.slice(12, -1)
      const cleaned = content.replace(/[`"'](.*)[`"']/, '$1')
        .replace(/\$\{[^}]+\}/g, '[value]')
      outputs.push(`[LOG] ${cleaned}`)
    }
  })

  if (outputs.length === 0) {
    // Generate language-specific mock output
    switch (language) {
      case 'python':
        return `Python 3.11.0\n> Running script...\nProcessing test event at 2024-01-01\n{"type": "test", "data": {"event": "test"}}\n\nExecution completed in 0.023s`
      case 'javascript':
      case 'typescript':
        return `Node.js v20.0.0\n> Running script...\nStarting workflow with input: {\n  "databaseId": "db_123",\n  "channel": "#updates"\n}\nFetched 2 pages from Notion\nPosting to #updates: • *Q4 Planning* — In Progress\n• *Product Roadmap* — Done\nResult: { success: true, processed: 2 }\n\nExecution completed in 0.187s`
      case 'sql':
        return `PostgreSQL 15.0\n> Executing SQL...\nCREATE TABLE ... OK\nCREATE TABLE ... OK\nCREATE TABLE ... OK\nCREATE INDEX ... OK\n\nAll statements executed successfully.`
      case 'bash':
        return `bash 5.2.0\n$ Running script...\nflowgraph-cli v1.0.0\nConnected to workspace: Demo Workspace\nWorkflows: 3 active\nLast run: 1 hour ago (COMPLETED)\n\nDone.`
      case 'json':
        return `Valid JSON ✓\nParsed ${code.split('\n').length} lines\nObject keys: ${Object.keys(JSON.parse(code) || {}).length}`
      default:
        return `> Script executed successfully\nLanguage: ${language}\nLines: ${lines.length}\nStatus: OK`
    }
  }

  return `> Running ${language} script...\n${outputs.join('\n')}\n\nExecution completed successfully.`
}
