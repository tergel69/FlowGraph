# FlowGraph — Visual Automation Platform

## 🚀 Project Overview
**FlowGraph** is a production-ready visual node-based automation platform for designing workflows connecting cloud services, triggered from browser/IDE, running securely in the cloud with real-time debugging.

**Live URL:** https://3000-i14hjtklbnkec3c77k376-2e77fc33.sandbox.novita.ai

## ✅ Completed Features

### 🔐 Authentication System
- JWT session-based login/register
- Bcrypt-style password hashing (Web Crypto API / PBKDF2)
- Session management with expiry
- Demo credentials: `demo@flowgraph.io` / `demo123`

### 📊 Real-Time Dashboard
- Live stats: total runs, success rate, avg duration, active workflows
- 7-day run activity chart with success/failure breakdown
- Top workflows ranked by usage
- SSE (Server-Sent Events) for real-time run notifications

### 🎨 Visual Workflow Builder
- Drag-and-drop node canvas with SVG bezier edges
- 5 node types: Trigger, Action, Condition, Transform, Delay
- Node properties panel with live editing
- Node palette drag-to-canvas and click-to-add
- Save/Run/Clear keyboard shortcuts (⌘S, Space, Del)
- Support for schedules, webhooks, manual, extension triggers

### ⚡ Workflow Execution Engine
- Real-time async workflow execution
- Step-by-step execution with realistic timing simulation
- Per-step logs, input/output tracking, error capture
- SSE broadcast of run events to connected clients
- Run retry functionality
- Webhook trigger endpoints

### 📋 Run History & Debugging
- Full run table with status badges, timing, trigger info
- Detailed run inspection: timeline, step logs, I/O inspector
- Filter runs by status
- Live polling for running workflows

### 🔌 Integration Manager
- 9 pre-configured integrations: Notion, Google, GitHub, Slack, Stripe, Airtable, Linear, SendGrid, HubSpot
- OAuth connection simulation (production: real OAuth flows)
- Credential status tracking (connected/expired/error)
- Scope management per integration
- One-click connect/disconnect

### 📚 Template Marketplace
- 8 curated workflow templates across 5 categories
- Full workflow code for each template (JavaScript)
- One-click template import → creates workflow + code file
- Tag-based and category filtering
- Rating and usage statistics

### 💻 VS Code-like Code IDE
- **Monaco Editor** (same engine as VS Code) in the browser
- Multi-language support: JavaScript, TypeScript, Python, SQL, Bash, JSON, HTML, CSS, Markdown
- File explorer with create/rename/delete
- Auto-save after 2 seconds of inactivity
- Built-in terminal with simulated code execution output
- Language detection from file extension
- Syntax highlighting, IntelliSense, bracket matching
- GitHub push integration UI
- Repository browser

### 🐙 GitHub Integration
- Push files to GitHub repos
- Repository browser
- Branch and commit message support
- Mock OAuth (production: real GitHub API)

### 🔧 Extensions
- **Chrome Extension** — Manifest V3, triggers workflows from browser
- **VS Code Extension** — Triggers workflows from IDE on git events
- Extension token system for auth
- Downloadable extension manifest packages

### 🎯 Command Palette (⌘K)
- Quick navigation across all sections
- Keyboard-driven workflow (↑/↓ arrows, Enter)
- Fuzzy search support

### ⚙️ Settings
- Profile management (name, email, password)
- Extension token management with copy
- Plan/subscription management
- All 4 extension download buttons (Chrome, Firefox, VS Code, CLI)

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Hono v4 (Cloudflare Workers) |
| Language | TypeScript |
| Editor | Monaco Editor (CDN) |
| Styling | Tailwind CSS (CDN) + Custom CSS variables |
| Icons | Font Awesome 6.5 |
| HTTP Client | Axios |
| Dates | Day.js |
| Crypto | Web Crypto API (PBKDF2) |
| Real-time | Server-Sent Events (SSE) |
| Build | Vite + @hono/vite-cloudflare-pages |
| Deploy | Wrangler (Cloudflare Pages) |

## 📡 API Endpoints

### Auth
- `POST /api/auth/register` — Create account
- `POST /api/auth/login` — Login, returns JWT token
- `POST /api/auth/logout` — Invalidate session
- `GET /api/auth/me` — Current user + stats

### Workflows
- `GET /api/workflows` — List user workflows
- `POST /api/workflows` — Create workflow
- `GET /api/workflows/:id` — Get workflow details
- `PUT /api/workflows/:id` — Update workflow
- `DELETE /api/workflows/:id` — Delete workflow
- `POST /api/workflows/:id/run` — Execute workflow

### Runs
- `GET /api/runs` — List runs (filter by workflowId)
- `GET /api/runs/:id` — Run details with step logs
- `POST /api/runs/:id/retry` — Retry failed run

### Integrations
- `GET /api/credentials` — List connected services
- `POST /api/credentials/connect` — Start OAuth flow
- `POST /api/credentials/mock-connect` — Simulate connection (demo)
- `DELETE /api/credentials/:id` — Disconnect service

### Code IDE
- `GET /api/files` — List user files
- `POST /api/files` — Create file
- `GET /api/files/:id` — Get file content
- `PUT /api/files/:id` — Update content/language
- `DELETE /api/files/:id` — Delete file
- `POST /api/files/:id/run` — Execute file
- `POST /api/code/run` — Run arbitrary code

### Other
- `GET /api/stats` — Dashboard statistics
- `GET /api/events` — SSE stream for real-time updates
- `GET /api/templates` — Template library (8 templates)
- `POST /api/templates/:id/use` — Import template
- `GET /api/github/repos` — User repositories
- `POST /api/github/push` — Push files
- `GET /api/extension/verify` — Validate extension token
- `POST /api/extension/trigger` — Trigger workflow from extension

## 🚀 Quick Start

```bash
# Install dependencies
npm install

# Development
npm run build
pm2 start ecosystem.config.cjs

# Test
curl http://localhost:3000/api/auth/login \
  -X POST -H 'Content-Type: application/json' \
  -d '{"email":"demo@flowgraph.io","password":"demo123"}'
```

## 🗄 Data Models

```
User { id, email, name, passwordHash, plan, workspaceId, extensionToken }
Workspace { id, name, ownerId }
Workflow { id, name, userId, triggerType, isActive, graph: { nodes[], edges[] } }
Run { id, workflowId, status, steps[], input, output, duration }
RunStep { id, nodeId, status, logs[], input, output, error }
Credential { id, userId, service, status, scopes, encryptedToken }
CodeFile { id, userId, name, language, content }
```

## 📱 User Guide

1. **Sign In**: Use `demo@flowgraph.io` / `demo123` or create a new account
2. **Dashboard**: View live stats, activity chart, and recent runs
3. **Builder**: Drag nodes from the palette to the canvas. Connect them by clicking handles. Press ⌘S to save.
4. **Run a Workflow**: Click the ▶ button on any workflow card or use the Builder's Run button
5. **IDE**: Open the Code IDE to write JavaScript/Python/SQL scripts. Press F5 or the Run button to execute.
6. **Templates**: Browse 8 templates, click "Use Template" to import as workflow + code file
7. **Integrations**: Connect Notion, GitHub, Slack etc.
8. **Extensions**: Download Chrome/VS Code extensions from Settings, use your extension token to link

## 📈 Deployment

- **Platform**: Cloudflare Pages (Workers runtime)
- **Status**: ✅ Active
- **Domain**: Sandbox URL (production: `app.flowgraph.io`)
- **Last Updated**: April 2026
