import { Hono } from 'hono'
import { db, generateId, getSessionUser, type CodeFile, type CodeProject } from '../lib/db'
import { executeCode } from '../lib/executor'

export const codeRouter = new Hono()

function auth(c: any) {
  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return null
  return getSessionUser(token)
}

// Projects
codeRouter.get('/projects', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const projects = Array.from(db.codeProjects.values())
    .filter(p => p.userId === user.id)
    .map(p => ({ ...p, fileCount: p.files.length }))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  return c.json({ projects, total: projects.length })
})

codeRouter.get('/projects/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  return c.json(proj)
})

codeRouter.post('/projects', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const body = await c.req.json()
  
  const projectId = generateId('proj')
  const defaultFiles = getDefaultFiles(body.language || 'javascript', body.name, projectId, user.id)
  
  const proj: CodeProject = {
    id: projectId,
    name: body.name || 'untitled-project',
    description: body.description,
    userId: user.id,
    language: body.language || 'javascript',
    framework: body.framework,
    files: defaultFiles,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  db.codeProjects.set(projectId, proj)
  return c.json(proj, 201)
})

codeRouter.put('/projects/:id', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  const body = await c.req.json()
  const updated = { ...proj, ...body, userId: user.id, updatedAt: new Date().toISOString() }
  db.codeProjects.set(proj.id, updated)
  return c.json(updated)
})

codeRouter.delete('/projects/:id', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  db.codeProjects.delete(proj.id)
  return c.json({ success: true })
})

// Files within project
codeRouter.put('/projects/:id/files/:fileId', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  const body = await c.req.json()
  const fileIdx = proj.files.findIndex(f => f.id === c.req.param('fileId'))
  if (fileIdx === -1) return c.json({ error: 'File not found' }, 404)
  
  proj.files[fileIdx] = { ...proj.files[fileIdx], ...body, updatedAt: new Date().toISOString() }
  proj.updatedAt = new Date().toISOString()
  db.codeProjects.set(proj.id, proj)
  return c.json(proj.files[fileIdx])
})

codeRouter.post('/projects/:id/files', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  const body = await c.req.json()
  const file: CodeFile = {
    id: generateId('file'),
    name: body.name,
    path: body.path || `/${body.name}`,
    content: body.content || getFileTemplate(body.language || inferLang(body.name), body.name),
    language: body.language || inferLang(body.name),
    userId: user.id,
    projectId: proj.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  proj.files.push(file)
  proj.updatedAt = new Date().toISOString()
  db.codeProjects.set(proj.id, proj)
  return c.json(file, 201)
})

codeRouter.delete('/projects/:id/files/:fileId', (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  proj.files = proj.files.filter(f => f.id !== c.req.param('fileId'))
  proj.updatedAt = new Date().toISOString()
  db.codeProjects.set(proj.id, proj)
  return c.json({ success: true })
})

// Code execution
codeRouter.post('/execute', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  
  const body = await c.req.json()
  const result = await executeCode(body.language || 'javascript', body.code || '', body.stdin)
  return c.json({ ...result, language: body.language, timestamp: new Date().toISOString() })
})

// GitHub operations
codeRouter.post('/projects/:id/github/push', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  const proj = db.codeProjects.get(c.req.param('id'))
  if (!proj || proj.userId !== user.id) return c.json({ error: 'Not found' }, 404)
  
  const body = await c.req.json()
  const { repo, branch = 'main', message = 'Update from FlowGraph IDE', token } = body
  
  if (!repo) return c.json({ error: 'repo required (e.g. username/repo)' }, 400)
  
  // GitHub API integration
  const githubToken = token || user.githubToken
  if (!githubToken) {
    // Simulate for demo
    proj.githubRepo = repo
    proj.githubBranch = branch
    proj.updatedAt = new Date().toISOString()
    db.codeProjects.set(proj.id, proj)
    return c.json({
      success: true,
      simulated: true,
      repo, branch, message,
      filesCommitted: proj.files.length,
      commitUrl: `https://github.com/${repo}/commit/demo_${generateId('sha').replace('sha_', '').slice(0, 7)}`,
      note: 'Demo mode: connect GitHub in Integrations for real push'
    })
  }
  
  try {
    // Real GitHub API push
    const results = []
    for (const file of proj.files) {
      const content = btoa(unescape(encodeURIComponent(file.content)))
      const filePath = file.path.replace(/^\//, '')
      
      // Get current file SHA if exists
      const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
        headers: { Authorization: `token ${githubToken}`, Accept: 'application/vnd.github.v3+json' }
      })
      const existing = getRes.ok ? await getRes.json() : null
      
      const pushRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
        method: 'PUT',
        headers: { Authorization: `token ${githubToken}`, Accept: 'application/vnd.github.v3+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content, sha: existing?.sha, branch })
      })
      
      if (pushRes.ok) results.push({ file: filePath, status: 'pushed' })
      else results.push({ file: filePath, status: 'failed' })
    }
    
    proj.githubRepo = repo; proj.githubBranch = branch
    proj.updatedAt = new Date().toISOString()
    db.codeProjects.set(proj.id, proj)
    
    return c.json({ success: true, repo, branch, message, results })
  } catch (err: any) {
    return c.json({ error: err.message }, 500)
  }
})

codeRouter.get('/projects/:id/github/repos', async (c) => {
  const user = auth(c)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)
  
  const token = c.req.query('token') || user.githubToken
  if (!token) {
    return c.json({
      repos: [
        { full_name: 'alexjohnson/notion-sync-bot', name: 'notion-sync-bot', private: false, description: 'Sync Notion to Slack', language: 'JavaScript', updated_at: new Date().toISOString() },
        { full_name: 'alexjohnson/flowgraph-utils', name: 'flowgraph-utils', private: true, description: 'FlowGraph utilities', language: 'TypeScript', updated_at: new Date().toISOString() },
      ],
      simulated: true
    })
  }
  
  try {
    const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=30', {
      headers: { Authorization: `token ${token}` }
    })
    const repos = await res.json()
    return c.json({ repos })
  } catch (err: any) {
    return c.json({ error: err.message }, 500)
  }
})

// Helper functions
function inferLang(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    js: 'javascript', ts: 'typescript', py: 'python', rb: 'ruby',
    go: 'go', rs: 'rust', java: 'java', php: 'php', cs: 'csharp',
    html: 'html', css: 'css', json: 'json', md: 'markdown',
    sh: 'bash', yml: 'yaml', yaml: 'yaml', sql: 'sql',
  }
  return map[ext || ''] || 'plaintext'
}

function getFileTemplate(lang: string, name: string): string {
  const templates: Record<string, string> = {
    javascript: `// ${name}\nconsole.log('Hello from FlowGraph IDE!');\n`,
    typescript: `// ${name}\nconst greeting: string = 'Hello from FlowGraph IDE!';\nconsole.log(greeting);\n`,
    python: `# ${name}\nprint('Hello from FlowGraph IDE!')\n`,
    html: `<!DOCTYPE html>\n<html>\n<head><title>${name}</title></head>\n<body>\n  <h1>Hello from FlowGraph IDE!</h1>\n</body>\n</html>\n`,
    css: `/* ${name} */\nbody {\n  font-family: sans-serif;\n}\n`,
    json: `{\n  "name": "${name}",\n  "version": "1.0.0"\n}\n`,
    sql: `-- ${name}\nSELECT * FROM users LIMIT 10;\n`,
    bash: `#!/bin/bash\n# ${name}\necho "Hello from FlowGraph IDE!"\n`,
  }
  return templates[lang] || `# ${name}\n`
}

function getDefaultFiles(language: string, projectName: string, projectId: string, userId: string): CodeFile[] {
  const now = new Date().toISOString()
  const makeFile = (name: string, content: string, lang?: string): CodeFile => ({
    id: generateId('file'), name, path: `/${name}`,
    content, language: lang || language,
    userId, projectId,
    createdAt: now, updatedAt: now,
  })
  
  const templates: Record<string, CodeFile[]> = {
    javascript: [
      makeFile('index.js', `// ${projectName}\n// FlowGraph IDE - JavaScript Project\n\nconst name = '${projectName}';\n\nfunction main() {\n  console.log(\`🚀 \${name} started!\`);\n  \n  // Your code here\n  const result = processData([1, 2, 3, 4, 5]);\n  console.log('Result:', result);\n}\n\nfunction processData(items) {\n  return items\n    .filter(n => n % 2 === 0)\n    .map(n => n * 2);\n}\n\nmain();\n`),
      makeFile('package.json', `{\n  "name": "${projectName}",\n  "version": "1.0.0",\n  "description": "",\n  "main": "index.js",\n  "scripts": {\n    "start": "node index.js",\n    "dev": "nodemon index.js",\n    "test": "jest"\n  },\n  "dependencies": {},\n  "devDependencies": {\n    "nodemon": "^3.0.0"\n  }\n}\n`, 'json'),
      makeFile('README.md', `# ${projectName}\n\nCreated with FlowGraph IDE.\n\n## Getting Started\n\n\`\`\`bash\nnpm install\nnpm start\n\`\`\`\n`, 'markdown'),
    ],
    typescript: [
      makeFile('index.ts', `// ${projectName}\n// FlowGraph IDE - TypeScript Project\n\ninterface Config {\n  name: string;\n  version: string;\n}\n\nconst config: Config = {\n  name: '${projectName}',\n  version: '1.0.0',\n};\n\nasync function main(): Promise<void> {\n  console.log(\`🚀 \${config.name} v\${config.version} started!\`);\n  \n  const numbers: number[] = [1, 2, 3, 4, 5];\n  const result = numbers\n    .filter((n: number) => n % 2 === 0)\n    .map((n: number) => n * 2);\n  \n  console.log('Even numbers doubled:', result);\n}\n\nmain().catch(console.error);\n`),
      makeFile('tsconfig.json', `{\n  "compilerOptions": {\n    "target": "ES2020",\n    "module": "CommonJS",\n    "strict": true,\n    "esModuleInterop": true,\n    "outDir": "./dist"\n  },\n  "include": ["*.ts"]\n}\n`, 'json'),
      makeFile('package.json', `{\n  "name": "${projectName}",\n  "version": "1.0.0",\n  "scripts": {\n    "build": "tsc",\n    "start": "node dist/index.js",\n    "dev": "ts-node index.ts"\n  },\n  "devDependencies": {\n    "typescript": "^5.0.0",\n    "ts-node": "^10.0.0"\n  }\n}\n`, 'json'),
    ],
    python: [
      makeFile('main.py', `# ${projectName}\n# FlowGraph IDE - Python Project\n\ndef process_data(items: list) -> list:\n    """Filter even numbers and double them."""\n    return [n * 2 for n in items if n % 2 == 0]\n\ndef main():\n    print(f"🚀 ${projectName} started!")\n    \n    numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]\n    result = process_data(numbers)\n    print(f"Even numbers doubled: {result}")\n    \n    # Integration example\n    data = {\n        "project": "${projectName}",\n        "processed": len(result),\n        "values": result\n    }\n    print(f"Output: {data}")\n\nif __name__ == "__main__":\n    main()\n`, 'python'),
      makeFile('requirements.txt', `# ${projectName} dependencies\nrequests>=2.28.0\npython-dotenv>=1.0.0\n`, 'plaintext'),
      makeFile('.env.example', `# Environment variables\nAPI_KEY=your_api_key_here\nDEBUG=false\n`, 'bash'),
    ],
    html: [
      makeFile('index.html', `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${projectName}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div id="app">\n    <h1>🚀 ${projectName}</h1>\n    <p>Created with FlowGraph IDE</p>\n    <button id="btn">Click me!</button>\n    <div id="output"></div>\n  </div>\n  <script src="script.js"></script>\n</body>\n</html>\n`, 'html'),
      makeFile('style.css', `/* ${projectName} styles */\n* { box-sizing: border-box; margin: 0; padding: 0; }\n\nbody {\n  font-family: system-ui, sans-serif;\n  background: #0f0f13;\n  color: #e2e8f0;\n  min-height: 100vh;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n}\n\n#app {\n  text-align: center;\n  padding: 40px;\n}\n\nh1 { font-size: 2rem; margin-bottom: 16px; }\np { color: #94a3b8; margin-bottom: 24px; }\n\nbutton {\n  background: #6366f1;\n  color: white;\n  border: none;\n  padding: 10px 24px;\n  border-radius: 8px;\n  font-size: 16px;\n  cursor: pointer;\n}\nbutton:hover { background: #4f46e5; }\n`, 'css'),
      makeFile('script.js', `// ${projectName}\ndocument.getElementById('btn').addEventListener('click', () => {\n  const output = document.getElementById('output');\n  output.innerHTML = '<p style="margin-top:16px;color:#22c55e">✓ Button clicked! FlowGraph IDE works!</p>';\n});\n`, 'javascript'),
    ],
  }
  return templates[language] || templates.javascript
}
