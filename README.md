# FlowGraph — Visual Automation Platform

## Project Overview
- **Name**: FlowGraph
- **Goal**: A visual, node-based automation platform where users design workflows that connect cloud services, trigger from browser/IDE context, and run securely in the cloud with real-time debugging.
- **Tech Stack**: Hono (Cloudflare Workers) + Vanilla JS SPA + TailwindCSS CDN + SVG Canvas

## Live URL
- **Sandbox**: https://3000-i14hjtklbnkec3c77k376-2e77fc33.sandbox.novita.ai

## Key Features

### ✅ Implemented
1. **Dashboard** — Stats, run chart (7-day), top workflows, quick actions
2. **Workflow Builder** — Visual canvas with draggable custom nodes:
   - Trigger nodes: Schedule, Webhook, Browser Extension, VS Code, Manual
   - Action nodes: Notion, Google, Slack, GitHub, HTTP, Email
   - Logic nodes: Condition (branching), Transform (map/filter/template), Delay
   - Node drag-and-drop from palette, canvas drag-to-reposition
   - SVG edge rendering with curved bezier paths
   - Node properties panel with type-specific config forms
   - Save/load workflows via REST API
3. **Run Dashboard** — Run history table with status badges, duration, filter by status
4. **Run Detail** — Step-by-step timeline, I/O JSON inspector, execution logs, retry button
5. **Integration Manager** — Connected/available services, OAuth connect/disconnect flows
6. **Template Marketplace** — 8 curated templates, category filter, tag badges, 1-click import
7. **Settings** — Profile, workspace, API keys, subscription plan, extension downloads
8. **Keyboard shortcuts**: `⌘N` new, `⌘S` save, `Esc` close panel

### REST API Endpoints
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/me` | Current user + workspace stats |
| GET | `/api/workflows` | List all workflows |
| GET | `/api/workflows/:id` | Get single workflow |
| POST | `/api/workflows` | Create workflow |
| PUT | `/api/workflows/:id` | Update workflow |
| DELETE | `/api/workflows/:id` | Delete workflow |
| GET | `/api/runs` | Run history (filterable by workflowId) |
| GET | `/api/runs/:id` | Run detail with steps |
| POST | `/api/runs/:id/retry` | Retry failed run |
| GET | `/api/credentials` | Connected integrations |
| POST | `/api/credentials/connect` | Initiate OAuth flow |
| DELETE | `/api/credentials/:id` | Disconnect service |
| GET | `/api/stats` | Dashboard analytics |
| GET | `/api/templates` | Template marketplace |

## Data Architecture

### Core Models (from spec — Prisma schema ready)
- **User** — Auth, workspace membership
- **Workspace** — Multi-tenant container
- **Workflow** — Graph JSON (nodes/edges) + trigger type + version
- **Run** — Execution instance with status (PENDING → RUNNING → COMPLETED/FAILED)
- **RunStep** — Per-node execution record with I/O JSON
- **Credential** — AES-256 encrypted OAuth tokens

### Storage (Current: In-Memory Mock)
- Production: PostgreSQL + Prisma ORM
- Queue: Redis + BullMQ workers
- Sessions: Auth.js / Clerk

## Workflow Node Types
| Type | Sub-types | Description |
|------|-----------|-------------|
| Trigger | SCHEDULE, WEBHOOK, EXTENSION_BROWSER, EXTENSION_VSCODE, MANUAL | Entry point of workflow |
| Action | notion, google, slack, github, http, email, linear | Calls external service |
| Condition | equals, contains, gt, lt, exists | Branching logic |
| Transform | map, filter, reduce, template | Data transformation |

## Architecture (from spec)
```
[Browser Extension] ─┐
[VS Code Extension] ─┼─► HTTPS/WebSocket ─► Hono API ─► Workflow Engine
[Webhooks/APIs] ─────┘                           │
                                          [Step Runner + Zod]
                                                 │
                                      [Redis + BullMQ Workers]
                                                 │
                                      [PostgreSQL + Prisma]
```

## Deployment
- **Platform**: Cloudflare Pages (Hono Worker)
- **Status**: ✅ Active (sandbox)
- **Build**: `npm run build` → Vite SSR bundle → `dist/_worker.js`
- **Dev**: PM2 + wrangler pages dev

## Development Phases Status
| Phase | Status |
|-------|--------|
| Foundation & Auth UI | ✅ Complete |
| Node Editor Core | ✅ Complete |
| Execution Engine (mock) | ✅ Complete |
| Run Streaming (SSE) | 🔲 Production TODO |
| Queue & Workers | 🔲 Production TODO |
| Real OAuth Integrations | 🔲 Production TODO |
| Browser Extension | 🔲 Production TODO |
| VS Code Extension | 🔲 Production TODO |
| Testing & Security | 🔲 Production TODO |

## Next Steps for Production
1. Replace mock data with PostgreSQL + Prisma
2. Add Auth.js / Clerk authentication
3. Implement BullMQ worker for async execution
4. Add SSE endpoint for real-time run streaming
5. Wire real OAuth for Notion, Google, Slack, GitHub
6. Build Chrome extension (Manifest V3) + VS Code extension
7. Add AES-256 credential encryption
8. Deploy workers to Render/Railway
