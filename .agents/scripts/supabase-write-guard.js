'use strict';

// PreToolUse hook for knowia-ap.
// Forces explicit user confirmation ("force_ask") before any mutating
// Supabase or Expo/EAS MCP tool call or mutating CLI command runs.
// Read-only operations pass through untouched.

const SUPABASE_READ_ONLY_TOOLS = new Set([
  'search_docs',
  'list_organizations',
  'get_organization',
  'list_projects',
  'get_project',
  'list_tables',
  'list_extensions',
  'list_migrations',
  'query_logs',
  'get_issues',
  'get_advisors',
  'get_project_url',
  'get_publishable_keys',
  'generate_typescript_types',
  'list_edge_functions',
  'get_edge_function',
  'list_branches',
  'list_notebooks',
  'get_notebook',
]);

const EXPO_READ_ONLY_TOOLS = new Set([
  'read_documentation',
  'search_documentation',
  'usage_budget_get',
  'workflow_info',
  'workflow_list',
  'workflow_logs',
  'workflow_validate',
  'build_list',
  'build_info',
  'build_logs',
  'sandbox_list',
  'sandbox_artifact_get',
  'sandbox_artifact_list',
  'sandbox_read_file',
  'observe_versions',
  'observe_metrics_summary',
  'observe_metrics',
  'observe_routes',
  'observe_event_names',
  'observe_events',
  'observe_session',
  'observe_span_names',
  'observe_spans',
  'observe_trace',
  'observe_errors',
  'observe_error_occurrences',
  'observe_error_breakdown',
  'sentry_issue',
  'simulator_get',
  'simulator_list',
  'testflight_crashes',
  'testflight_feedback',
  'appstore_reviews',
  'playstore_crashes',
  'playstore_reviews',
]);

const SUPABASE_CLI_WRITE_PATTERNS = [
  /\bsupabase\s+db\s+(push|reset|remote\s+commit)\b/i,
  /\bsupabase\s+migration\s+(up|repair|squash)\b/i,
  /\bsupabase\s+functions\s+(deploy|delete)\b/i,
  /\bsupabase\s+secrets\s+(set|unset)\b/i,
  /\bsupabase\s+projects\s+(create|delete)\b/i,
  /\bsupabase\s+branches\s+(create|delete|pause|restore|update)\b/i,
  /\bsupabase\s+config\s+push\b/i,
];

const EAS_CLI_WRITE_PATTERNS = [
  /\beas\s+(build|submit|update|deploy)\b(?!\s*:?\s*(list|view|status)\b)/i,
  /\beas\s+(build|submit|update):?(cancel|create|delete|republish|rollback)\b/i,
  /\beas\s+workflow:(run|cancel)\b/i,
  /\beas\s+(secret|env):(create|push|delete)\b/i,
  /\beas\s+(channel|branch):(create|edit|delete|rename|rollout|pause|resume)\b/i,
  /\beas\s+credentials\b/i,
];

function respond(obj) {
  process.stdout.write(JSON.stringify(obj));
}

function handlePayload(payload) {
  const toolCall = payload && payload.toolCall;
  if (!toolCall || !toolCall.name) {
    respond({});
    return;
  }

  const name = String(toolCall.name);
  const args = toolCall.args || {};

  // 1. Lazy MCP tool call: call_mcp_tool(ServerName, ToolName, Arguments)
  if (name === 'call_mcp_tool') {
    const server = String(args.ServerName || '');
    const tool = String(args.ToolName || '');
    if (server === 'supabase_mcp' && !SUPABASE_READ_ONLY_TOOLS.has(tool)) {
      respond({
        decision: 'force_ask',
        reason: `Supabase yazma/değiştirme aracı (${tool}) için her seferinde açık kullanıcı onayı gerekiyor.`,
      });
      return;
    }
    if (server === 'expo_expo' && !EXPO_READ_ONLY_TOOLS.has(tool)) {
      respond({
        decision: 'force_ask',
        reason: `Expo/EAS yazma aracı (${tool}) için her seferinde açık kullanıcı onayı gerekiyor.`,
      });
      return;
    }
    respond({});
    return;
  }

  // 2. Direct/eager MCP tool names (defensive fallback)
  if (name.startsWith('mcp_supabase')) {
    const shortName = name.replace(/^mcp_supabase[^_]*_/, '');
    if (!SUPABASE_READ_ONLY_TOOLS.has(shortName)) {
      respond({
        decision: 'force_ask',
        reason: `Supabase yazma/değiştirme aracı (${shortName}) için her seferinde açık kullanıcı onayı gerekiyor.`,
      });
      return;
    }
    respond({});
    return;
  }

  if (name.startsWith('mcp_expo')) {
    const shortName = name.replace(/^mcp_expo[^_]*_/, '');
    if (!EXPO_READ_ONLY_TOOLS.has(shortName)) {
      respond({
        decision: 'force_ask',
        reason: `Expo/EAS yazma aracı (${shortName}) için her seferinde açık kullanıcı onayı gerekiyor.`,
      });
      return;
    }
    respond({});
    return;
  }

  // 3. Shell commands invoking mutating Supabase or EAS CLI actions
  if (name === 'run_command') {
    const cmd = String(args.CommandLine || '');
    if (SUPABASE_CLI_WRITE_PATTERNS.some((re) => re.test(cmd))) {
      respond({
        decision: 'force_ask',
        reason: 'Canlı Supabase ortamını etkileyebilecek CLI komutu için açık kullanıcı onayı gerekiyor.',
      });
      return;
    }
    if (EAS_CLI_WRITE_PATTERNS.some((re) => re.test(cmd))) {
      respond({
        decision: 'force_ask',
        reason: 'EAS build/submit/update/mağaza işlemini etkileyebilecek CLI komutu için açık kullanıcı onayı gerekiyor.',
      });
      return;
    }
    respond({});
    return;
  }

  respond({});
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});
process.stdin.on('end', () => {
  try {
    const payload = raw.trim() ? JSON.parse(raw) : {};
    handlePayload(payload);
  } catch {
    respond({});
  }
});
