// ============================================================
// FlowGraph — Template Library
// ============================================================

export const TEMPLATES = [
  {
    id: 't1', name: 'Notion Weekly Digest', category: 'Productivity',
    description: 'Fetch Notion pages every Monday morning and post a formatted digest to Slack. Perfect for team standups.',
    uses: 1247, rating: 4.8, author: 'FlowGraph Team',
    tags: ['notion', 'slack', 'schedule', 'digest'],
    triggerType: 'SCHEDULE', emoji: '📋',
    preview: 'Schedule → Fetch Notion → Format → Post Slack',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Every Monday 9am', subType: 'cron', cron: '0 9 * * 1' } },
        { id: 'n2', type: 'action', position: { x: 320, y: 200 }, data: { label: 'Query Notion DB', service: 'notion', action: 'query_database' } },
        { id: 'n3', type: 'transform', position: { x: 560, y: 200 }, data: { label: 'Format Digest', transformType: 'template' } },
        { id: 'n4', type: 'action', position: { x: 800, y: 200 }, data: { label: 'Post to Slack', service: 'slack', action: 'post_message' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' }, { id: 'e3', source: 'n3', target: 'n4' }]
    },
    code: `// Notion Weekly Digest Workflow
const notion = require('@notionhq/client');
const slack = require('@slack/web-api');

const notionClient = new notion.Client({ auth: process.env.NOTION_TOKEN });
const slackClient = new slack.WebClient(process.env.SLACK_TOKEN);

async function run() {
  // Fetch pages from Notion
  const response = await notionClient.databases.query({
    database_id: process.env.NOTION_DATABASE_ID,
    filter: { property: 'Status', select: { does_not_equal: 'Done' } }
  });

  // Format digest
  const items = response.results.map(page => {
    const title = page.properties.Name?.title?.[0]?.plain_text || 'Untitled';
    const status = page.properties.Status?.select?.name || 'No Status';
    return \`• *\${title}* — \${status}\`;
  });

  // Post to Slack
  await slackClient.chat.postMessage({
    channel: process.env.SLACK_CHANNEL,
    text: '📋 Weekly Digest',
    blocks: [{
      type: 'section',
      text: { type: 'mrkdwn', text: items.join('\\n') || 'No items this week!' }
    }]
  });

  console.log(\`Digest sent with \${items.length} items\`);
}

run().catch(console.error);`
  },
  {
    id: 't2', name: 'GitHub PR → Linear Issue', category: 'Engineering',
    description: 'Automatically create Linear issues and notify your team when GitHub PRs are opened or merged.',
    uses: 892, rating: 4.6, author: 'Community',
    tags: ['github', 'linear', 'webhook', 'pr'],
    triggerType: 'WEBHOOK', emoji: '🔄',
    preview: 'GitHub Webhook → Condition → Create Linear Issue',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'GitHub PR Event', subType: 'webhook', event: 'pull_request' } },
        { id: 'n2', type: 'condition', position: { x: 320, y: 200 }, data: { label: 'Is Opened?', field: 'action', operator: 'equals', value: 'opened' } },
        { id: 'n3', type: 'action', position: { x: 560, y: 120 }, data: { label: 'Create Linear Issue', service: 'linear', action: 'create_issue' } },
        { id: 'n4', type: 'action', position: { x: 560, y: 300 }, data: { label: 'Add PR Label', service: 'github', action: 'add_label' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n3', label: 'true' },
        { id: 'e3', source: 'n2', target: 'n4', label: 'false' },
      ]
    },
    code: `// GitHub PR to Linear Issue Automation
async function handlePREvent(payload) {
  const { action, pull_request, repository } = payload;
  
  if (action === 'opened') {
    // Create Linear issue
    const issue = await createLinearIssue({
      title: \`PR: \${pull_request.title}\`,
      description: pull_request.body,
      url: pull_request.html_url,
      labels: ['from-github']
    });
    console.log('Created Linear issue:', issue.id);
    
    // Add label to PR
    await addGitHubLabel(
      repository.owner.login,
      repository.name,
      pull_request.number,
      'in-review'
    );
  } else if (action === 'merged') {
    await closeLinearIssue(pull_request.title);
  }
}

// Register webhook handler
module.exports = { handlePREvent };`
  },
  {
    id: 't3', name: 'Google Form → Airtable', category: 'Data',
    description: 'Sync Google Form responses to Airtable in real-time. Great for lead capture and surveys.',
    uses: 634, rating: 4.5, author: 'FlowGraph Team',
    tags: ['google', 'airtable', 'webhook', 'forms'],
    triggerType: 'WEBHOOK', emoji: '📊',
    preview: 'Form Submit → Parse Data → Validate → Airtable Insert',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Form Submission', subType: 'webhook' } },
        { id: 'n2', type: 'transform', position: { x: 320, y: 200 }, data: { label: 'Parse Fields', transformType: 'json_parse' } },
        { id: 'n3', type: 'condition', position: { x: 560, y: 200 }, data: { label: 'Has Email?', field: 'email', operator: 'exists' } },
        { id: 'n4', type: 'action', position: { x: 800, y: 200 }, data: { label: 'Insert to Airtable', service: 'airtable', action: 'create_record' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n4', label: 'true' }
      ]
    },
    code: `// Google Form to Airtable Sync
const Airtable = require('airtable');

const base = new Airtable({ apiKey: process.env.AIRTABLE_TOKEN })
  .base(process.env.AIRTABLE_BASE_ID);

async function syncFormResponse(formData) {
  const { name, email, message, timestamp } = formData;
  
  if (!email) {
    console.warn('Skipping: no email provided');
    return;
  }
  
  const record = await base(process.env.AIRTABLE_TABLE).create({
    Name: name || 'Anonymous',
    Email: email,
    Message: message || '',
    'Submitted At': timestamp || new Date().toISOString(),
    Status: 'New'
  });
  
  console.log('Created Airtable record:', record.id);
  return record;
}

module.exports = { syncFormResponse };`
  },
  {
    id: 't4', name: 'Browser Context Saver', category: 'Research',
    description: 'Save the current webpage context, highlights, and notes to Notion via the FlowGraph browser extension.',
    uses: 421, rating: 4.7, author: 'Community',
    tags: ['browser', 'notion', 'extension', 'research'],
    triggerType: 'EXTENSION_BROWSER', emoji: '🌐',
    preview: 'Browser Extension → Extract Context → Save to Notion',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Browser Extension', subType: 'extension_browser' } },
        { id: 'n2', type: 'transform', position: { x: 320, y: 200 }, data: { label: 'Extract Metadata', transformType: 'extract' } },
        { id: 'n3', type: 'action', position: { x: 560, y: 200 }, data: { label: 'Create Notion Page', service: 'notion', action: 'create_page' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' }]
    },
    code: `// Browser Context Saver
// Triggered by FlowGraph Chrome Extension

async function saveContext(context) {
  const { url, title, selectedText, screenshot, timestamp } = context;
  
  // Create Notion page
  const page = await notion.pages.create({
    parent: { database_id: process.env.NOTION_RESEARCH_DB },
    properties: {
      Title: { title: [{ text: { content: title } }] },
      URL: { url },
      'Saved At': { date: { start: timestamp } },
      Tags: { multi_select: [{ name: 'research' }] }
    },
    children: [
      { object: 'block', type: 'quote', quote: { rich_text: [{ text: { content: selectedText } }] } },
      { object: 'block', type: 'paragraph', paragraph: { rich_text: [{ text: { content: url } }] } }
    ]
  });
  
  return { pageId: page.id, url: page.url };
}

module.exports = { saveContext };`
  },
  {
    id: 't5', name: 'Failed Run Alert', category: 'DevOps',
    description: 'Monitor for failed workflow runs and send email/Slack alerts with full diagnostic data.',
    uses: 318, rating: 4.4, author: 'FlowGraph Team',
    tags: ['monitoring', 'email', 'slack', 'alerts'],
    triggerType: 'SCHEDULE', emoji: '🚨',
    preview: 'Schedule → Check Runs → Filter Failed → Alert',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Every 15 minutes', subType: 'cron', cron: '*/15 * * * *' } },
        { id: 'n2', type: 'action', position: { x: 320, y: 200 }, data: { label: 'Get Recent Runs', service: 'flowgraph', action: 'get_runs' } },
        { id: 'n3', type: 'condition', position: { x: 560, y: 200 }, data: { label: 'Any Failed?', field: 'failed_count', operator: 'gt', value: 0 } },
        { id: 'n4', type: 'action', position: { x: 800, y: 200 }, data: { label: 'Send Slack Alert', service: 'slack', action: 'post_message' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n4', label: 'true' }
      ]
    },
    code: `// Failed Run Alert System
async function checkAndAlert() {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  
  const runs = await fetch(\`/api/runs?since=\${since}&status=FAILED\`)
    .then(r => r.json());
  
  if (runs.total === 0) {
    console.log('No failed runs in the last 15 minutes');
    return;
  }
  
  const message = runs.runs.map(run => 
    \`❌ *\${run.workflowName}* failed at \${run.startedAt}\\n   Error: \${run.error}\`
  ).join('\\n\\n');
  
  await postSlackAlert({
    channel: '#alerts',
    text: \`🚨 \${runs.total} workflow(s) failed!\`,
    blocks: [{
      type: 'section',
      text: { type: 'mrkdwn', text: message }
    }]
  });
}

module.exports = { checkAndAlert };`
  },
  {
    id: 't6', name: 'VS Code Git Logger', category: 'Engineering',
    description: 'Log git commits from VS Code to a shared team Notion database for team visibility.',
    uses: 276, rating: 4.3, author: 'Community',
    tags: ['vscode', 'git', 'notion', 'logging'],
    triggerType: 'EXTENSION_VSCODE', emoji: '💻',
    preview: 'VS Code Extension → Git Event → Log to Notion',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'VS Code Git Commit', subType: 'extension_vscode' } },
        { id: 'n2', type: 'transform', position: { x: 320, y: 200 }, data: { label: 'Extract Commit Info', transformType: 'extract' } },
        { id: 'n3', type: 'action', position: { x: 560, y: 200 }, data: { label: 'Log to Notion', service: 'notion', action: 'create_page' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' }]
    },
    code: `// VS Code Git Commit Logger
// Triggered by FlowGraph VS Code Extension on git commit

async function logCommit(commitData) {
  const { message, author, hash, branch, files, repository, timestamp } = commitData;
  
  await notion.pages.create({
    parent: { database_id: process.env.COMMITS_DB_ID },
    properties: {
      Message: { title: [{ text: { content: message } }] },
      Author: { rich_text: [{ text: { content: author } }] },
      Hash: { rich_text: [{ text: { content: hash.slice(0, 7) } }] },
      Branch: { rich_text: [{ text: { content: branch } }] },
      Repository: { rich_text: [{ text: { content: repository } }] },
      Files: { number: files.length },
      'Committed At': { date: { start: timestamp } }
    }
  });
  
  console.log(\`Logged commit \${hash.slice(0, 7)}: \${message}\`);
}

module.exports = { logCommit };`
  },
  {
    id: 't7', name: 'Stripe Payment → CRM', category: 'Sales',
    description: 'Create CRM contacts and send welcome email automatically on successful Stripe payments.',
    uses: 547, rating: 4.9, author: 'FlowGraph Team',
    tags: ['stripe', 'crm', 'email', 'payments'],
    triggerType: 'WEBHOOK', emoji: '💳',
    preview: 'Stripe Event → Parse → Create CRM Contact → Welcome Email',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Stripe Webhook', subType: 'webhook', event: 'payment_intent.succeeded' } },
        { id: 'n2', type: 'transform', position: { x: 320, y: 200 }, data: { label: 'Extract Customer', transformType: 'extract' } },
        { id: 'n3', type: 'action', position: { x: 560, y: 200 }, data: { label: 'Create CRM Contact', service: 'hubspot', action: 'create_contact' } },
        { id: 'n4', type: 'action', position: { x: 800, y: 200 }, data: { label: 'Send Welcome Email', service: 'sendgrid', action: 'send_email' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n4' }
      ]
    },
    code: `// Stripe Payment to CRM
const stripe = require('stripe')(process.env.STRIPE_SECRET);

async function handlePayment(event) {
  if (event.type !== 'payment_intent.succeeded') return;
  
  const paymentIntent = event.data.object;
  const customer = await stripe.customers.retrieve(paymentIntent.customer);
  
  // Create HubSpot contact
  const contact = await createHubSpotContact({
    email: customer.email,
    firstname: customer.name?.split(' ')[0],
    lastname: customer.name?.split(' ').slice(1).join(' '),
    phone: customer.phone,
    amount_paid: paymentIntent.amount / 100,
    plan: paymentIntent.metadata.plan || 'standard'
  });
  
  // Send welcome email
  await sendWelcomeEmail({
    to: customer.email,
    name: customer.name || 'Customer',
    plan: paymentIntent.metadata.plan,
    amount: \`$\${paymentIntent.amount / 100}\`
  });
  
  console.log(\`Processed payment for \${customer.email}, created contact \${contact.id}\`);
}

module.exports = { handlePayment };`
  },
  {
    id: 't8', name: 'Daily Report Generator', category: 'Analytics',
    description: 'Aggregate metrics from multiple sources and generate daily PDF/Slack reports automatically.',
    uses: 389, rating: 4.6, author: 'Community',
    tags: ['analytics', 'reporting', 'schedule', 'metrics'],
    triggerType: 'SCHEDULE', emoji: '📈',
    preview: 'Daily Cron → Fetch Metrics → Aggregate → Generate Report → Send',
    graph: {
      nodes: [
        { id: 'n1', type: 'trigger', position: { x: 80, y: 200 }, data: { label: 'Daily at 8am', subType: 'cron', cron: '0 8 * * *' } },
        { id: 'n2', type: 'action', position: { x: 280, y: 200 }, data: { label: 'Fetch Analytics', service: 'google', action: 'analytics_report' } },
        { id: 'n3', type: 'action', position: { x: 480, y: 200 }, data: { label: 'Fetch Revenue', service: 'stripe', action: 'get_revenue' } },
        { id: 'n4', type: 'transform', position: { x: 680, y: 200 }, data: { label: 'Compile Report', transformType: 'aggregate' } },
        { id: 'n5', type: 'action', position: { x: 880, y: 200 }, data: { label: 'Send Slack Report', service: 'slack', action: 'post_message' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n1', target: 'n3' },
        { id: 'e3', source: 'n2', target: 'n4' }, { id: 'e4', source: 'n3', target: 'n4' },
        { id: 'e5', source: 'n4', target: 'n5' }
      ]
    },
    code: `// Daily Report Generator
const dayjs = require('dayjs');

async function generateDailyReport() {
  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  
  // Fetch data in parallel
  const [analytics, revenue, signups] = await Promise.all([
    fetchGoogleAnalytics(yesterday),
    fetchStripeRevenue(yesterday),
    fetchNewSignups(yesterday)
  ]);
  
  const report = {
    date: yesterday,
    visitors: analytics.sessions,
    pageviews: analytics.pageviews,
    revenue: revenue.total,
    mrr: revenue.mrr,
    newSignups: signups.count,
    churn: revenue.churn
  };
  
  // Format and send
  const message = \`
📊 *Daily Report — \${yesterday}*

👥 Visitors: \${report.visitors.toLocaleString()}
📄 Pageviews: \${report.pageviews.toLocaleString()}
💰 Revenue: $\${report.revenue.toLocaleString()}
📈 MRR: $\${report.mrr.toLocaleString()}
✨ New Signups: \${report.newSignups}
📉 Churn: \${report.churn}%
\`.trim();

  await postToSlack('#metrics', message);
  console.log('Daily report sent:', report);
}

module.exports = { generateDailyReport };`
  }
]
