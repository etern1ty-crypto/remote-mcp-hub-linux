import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  PingRequestSchema,
  InitializeRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

import { loadConfig, saveConfig, generateSecureToken } from './config.js';
import { getAllMcpTools, executeMcpTool } from './mcpRegistry.js';
import { tunnelManager } from './tunnel.js';
import * as fileTools from './tools/fileTools.js';
import * as cmdTools from './tools/cmdTools.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let config = loadConfig();
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// Global CORS configuration
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-session-id', 'Accept', 'Cache-Control', 'X-Requested-With']
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Static files for Web UI
app.use(express.static(path.join(__dirname, '..', 'public')));

// Activity log store
const activityLogs = [];
const activeTransports = new Map(); // sessionId -> SSEServerTransport

function addActivityLog(entry) {
  const logItem = {
    id: 'log_' + crypto.randomUUID().slice(0, 8),
    timestamp: new Date().toISOString(),
    ...entry
  };
  activityLogs.unshift(logItem);
  if (activityLogs.length > 500) {
    activityLogs.pop();
  }

  broadcastWs({ type: 'activity_log', log: logItem });
  return logItem;
}

function broadcastWs(data) {
  const msg = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

// Forward tunnel events to WebSocket clients
tunnelManager.on('status', (status) => {
  broadcastWs({ type: 'tunnel_status', status });
});
tunnelManager.on('log', (log) => {
  broadcastWs({ type: 'tunnel_log', log });
});

// Middleware: Authenticate Bearer Token for MCP and API endpoints
function authMiddleware(req, res, next) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const isLocalRequest = req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1';
  const isWebUiApi = req.path.startsWith('/api/');

  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader) {
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.substring(7).trim();
    } else {
      token = authHeader.trim();
    }
  } else if (req.query.token) {
    token = req.query.token;
  } else if (req.query.bearer) {
    token = req.query.bearer;
  }

  const isSsePath = req.path === '/sse' || (req.path === '/' && (req.headers.accept?.includes('text/event-stream') || req.query.sse === '1'));
  const isMcpPath = req.path === '/message' || req.path === '/mcp';

  // Check if session ID was previously authenticated
  const sessionId = req.query.sessionId || req.headers['x-session-id'];
  const hasSession = sessionId && activeTransports.has(sessionId);

  if (isSsePath || isMcpPath) {
    // If established session or valid token
    if (!hasSession && (!token || token !== config.bearerToken)) {
      console.log(`[Auth 401] Path: ${req.path}, IP: ${req.ip}, User-Agent: ${req.headers['user-agent'] || 'unknown'}, Token provided: ${token ? 'yes (mismatch)' : 'no'}`);
      res.setHeader('WWW-Authenticate', 'Bearer realm="mcp", error="invalid_token"');
      return res.status(401).json({
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: 'Unauthorized: Invalid or missing Bearer token'
        },
        id: req.body?.id ?? null
      });
    }
  } else if (isWebUiApi && !isLocalRequest) {
    if (!token || token !== config.bearerToken) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="mcp"');
      return res.status(401).json({ error: 'Unauthorized: Invalid or missing Bearer token' });
    }
  }

  next();
}

app.use(authMiddleware);

// ==========================================
// OFFICIAL MCP SERVER INSTANCE
// ==========================================

function createMcpServerInstance() {
  const mcpServer = new Server(
    {
      name: 'remote-desktop-commander-hub',
      version: '1.0.0',
      description: 'Desktop Commander & Local PC CMD MCP Server with Bearer Token'
    },
    {
      capabilities: {
        tools: {
          listChanged: false
        },
        logging: {}
      }
    }
  );

  // 1. tools/list
  mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await getAllMcpTools();
    console.log(`[MCP Tools List] Delivering ${tools.length} tools (Desktop Commander + CMD)`);
    return {
      tools
    };
  });

  // 2. tools/call
  mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const startTime = Date.now();
    let logEntry = {
      tool: name,
      arguments: args,
      status: 'running',
      durationMs: 0
    };

    console.log(`[MCP Tool Call] Tool: "${name}", Args: ${JSON.stringify(args)}`);

    try {
      const result = await executeMcpTool(name, args || {}, config);
      const durationMs = Date.now() - startTime;

      logEntry.status = 'success';
      logEntry.durationMs = durationMs;
      logEntry.resultPreview = result.content?.[0]?.text?.slice(0, 300) || '';
      addActivityLog(logEntry);

      return {
        content: result.content,
        isError: false
      };
    } catch (err) {
      const durationMs = Date.now() - startTime;
      logEntry.status = 'error';
      logEntry.durationMs = durationMs;
      logEntry.error = err.message;
      addActivityLog(logEntry);

      console.error(`[MCP Tool Error] "${name}":`, err.message);
      return {
        content: [
          {
            type: 'text',
            text: `[Error executing tool "${name}"]: ${err.message}`
          }
        ],
        isError: true
      };
    }
  });

  return mcpServer;
}

// 1. GET /sse & GET / (with Accept: text/event-stream)
app.get(['/sse', '/'], async (req, res, next) => {
  const isSse = req.path === '/sse' || req.headers.accept?.includes('text/event-stream') || req.query.sse === '1';
  if (!isSse) {
    return next(); // Let static file server handle regular GET / for browser UI
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;

  // Set headers without sending writeHead yet (SSEServerTransport will call writeHead)
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Access-Control-Allow-Origin', '*');

  // Endpoint URL where client sends POST messages
  const messageEndpoint = '/message';

  console.log(`[SSE Handshake] Starting SSE session for client: ${req.headers['user-agent'] || req.ip}, Host: ${host}`);

  const transport = new SSEServerTransport(messageEndpoint, res);
  const mcpServer = createMcpServerInstance();

  activeTransports.set(transport.sessionId, transport);

  addActivityLog({
    tool: 'system:sse_connect',
    arguments: { sessionId: transport.sessionId, ip: req.ip, host, userAgent: req.headers['user-agent'] },
    status: 'success',
    durationMs: 0,
    resultPreview: `Client connected (Session: ${transport.sessionId})`
  });

  // Keep-alive ping comment every 10 seconds to keep tunnel active
  const keepAliveTimer = setInterval(() => {
    try {
      res.write(': ping\n\n');
      if (typeof res.flush === 'function') res.flush();
    } catch {
      clearInterval(keepAliveTimer);
    }
  }, 10000);

  transport.onclose = () => {
    clearInterval(keepAliveTimer);
    console.log(`[SSE Closed] Session: ${transport.sessionId}`);
    activeTransports.delete(transport.sessionId);
    addActivityLog({
      tool: 'system:sse_disconnect',
      arguments: { sessionId: transport.sessionId },
      status: 'info',
      durationMs: 0,
      resultPreview: `Client disconnected (Session: ${transport.sessionId})`
    });
  };

  transport.onerror = (err) => {
    console.error(`[SSE Error] Session ${transport.sessionId}:`, err);
  };

  await mcpServer.connect(transport);

  // Cloudflare buffer flush padding: forces Cloudflare edge proxy to flush the initial SSE event chunk immediately!
  try {
    res.write(`: ${' '.repeat(2048)}\n\n`);
  } catch (e) {
    // ignore
  }
});

// 2. POST /message - MCP Message Receiver
app.post('/message', async (req, res) => {
  const sessionId = req.query.sessionId || req.headers['x-session-id'];
  let transport = sessionId ? activeTransports.get(sessionId) : null;
  
  if (!transport && activeTransports.size === 1) {
    transport = activeTransports.values().next().value;
  }

  console.log(`[MCP POST /message] Method: ${req.body?.method}, SessionId: ${sessionId || 'none'}, Transport found: ${!!transport}`);

  if (!transport) {
    console.warn(`[MCP POST /message] Session not found: ${sessionId}`);
    return res.status(404).json({ error: 'Session not found' });
  }

  // Pass req.body as 3rd argument since express.json() already parsed the stream
  await transport.handlePostMessage(req, res, req.body);
});

// 3. POST /mcp, POST /sse & POST / - Direct Streamable JSON-RPC Endpoint (for Notion, cURL & HTTP Clients)
app.post(['/mcp', '/sse', '/'], async (req, res) => {
  const { id, method, params } = req.body || {};
  console.log(`[MCP POST ${req.path}] Method: ${method}, id: ${id}`);

  if (method === 'initialize') {
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: {
          tools: {
            listChanged: false
          }
        },
        serverInfo: {
          name: 'remote-mcp-hub',
          version: '1.0.0'
        }
      }
    });
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    return res.json({ jsonrpc: '2.0', id: id ?? null, result: {} });
  }

  if (method === 'tools/list') {
    const tools = await getAllMcpTools();
    console.log(`[MCP POST ${req.path}] Delivering ${tools.length} tools`);
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: { tools }
    });
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = params || {};
    const startTime = Date.now();
    try {
      const result = await executeMcpTool(name, args || {}, config);
      addActivityLog({
        tool: name,
        arguments: args,
        status: 'success',
        durationMs: Date.now() - startTime,
        resultPreview: result.content?.[0]?.text?.slice(0, 300) || ''
      });
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: { content: result.content, isError: false }
      });
    } catch (err) {
      addActivityLog({
        tool: name,
        arguments: args,
        status: 'error',
        durationMs: Date.now() - startTime,
        error: err.message
      });
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          content: [{ type: 'text', text: `[Error executing tool "${name}"]: ${err.message}` }],
          isError: true
        }
      });
    }
  }

  return res.status(404).json({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` }
  });
});

// ==========================================
// REST API FOR WEB UI & CONTROL PANEL
// ==========================================

app.get('/api/status', async (req, res) => {
  const tunnelStatus = tunnelManager.getStatus();
  const tools = await getAllMcpTools();
  res.json({
    server: {
      uptime: process.uptime(),
      port: config.port,
      activeSseConnections: activeTransports.size,
      totalActivityLogs: activityLogs.length,
      nodeVersion: process.version,
      platform: process.platform,
      engine: 'Desktop Commander + Local PC Bridge'
    },
    tunnel: tunnelStatus,
    config: {
      port: config.port,
      bearerToken: config.bearerToken,
      allowedRoots: config.allowedRoots,
      allowCommandExecution: config.allowCommandExecution,
      defaultCommandTimeoutMs: config.defaultCommandTimeoutMs,
      maxFileSizeReadMb: config.maxFileSizeReadMb
    },
    toolsCount: tools.length,
    tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
  });
});

app.post('/api/token/regenerate', (req, res) => {
  config.bearerToken = generateSecureToken();
  saveConfig(config);
  addActivityLog({
    tool: 'system:token_regenerate',
    arguments: {},
    status: 'success',
    durationMs: 0,
    resultPreview: 'Bearer token regenerated'
  });
  broadcastWs({ type: 'config_updated', config });
  res.json({ success: true, bearerToken: config.bearerToken });
});

app.post('/api/config', (req, res) => {
  const { allowedRoots, allowCommandExecution, defaultCommandTimeoutMs, maxFileSizeReadMb, bearerToken } = req.body;

  if (typeof allowCommandExecution === 'boolean') config.allowCommandExecution = allowCommandExecution;
  if (Array.isArray(allowedRoots)) config.allowedRoots = allowedRoots.filter(r => typeof r === 'string' && r.trim().length > 0);
  if (defaultCommandTimeoutMs && parseInt(defaultCommandTimeoutMs, 10) > 0) config.defaultCommandTimeoutMs = parseInt(defaultCommandTimeoutMs, 10);
  if (maxFileSizeReadMb && parseInt(maxFileSizeReadMb, 10) > 0) config.maxFileSizeReadMb = parseInt(maxFileSizeReadMb, 10);
  if (bearerToken && typeof bearerToken === 'string' && bearerToken.trim().length > 0) config.bearerToken = bearerToken.trim();

  saveConfig(config);
  broadcastWs({ type: 'config_updated', config });
  res.json({ success: true, config });
});

app.post('/api/tunnel/start', async (req, res) => {
  try {
    const status = await tunnelManager.start(config.port);
    res.json({ success: true, tunnel: status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, tunnel: tunnelManager.getStatus() });
  }
});

app.post('/api/tunnel/stop', async (req, res) => {
  try {
    const status = await tunnelManager.stop();
    res.json({ success: true, tunnel: status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/logs', (req, res) => {
  res.json({ logs: activityLogs });
});

app.post('/api/logs/clear', (req, res) => {
  activityLogs.length = 0;
  broadcastWs({ type: 'logs_cleared' });
  res.json({ success: true });
});

app.get('/api/fs/list', async (req, res) => {
  try {
    const targetPath = req.query.path || process.cwd();
    const result = await fileTools.listDirectory({
      path: targetPath,
      limit: req.query.limit || 200,
      offset: req.query.offset || 0,
      recursive: req.query.recursive === 'true',
      config
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.get('/api/fs/read', async (req, res) => {
  try {
    const targetPath = req.query.path;
    const result = await fileTools.readFileLines({
      path: targetPath,
      start_line: req.query.start_line || 1,
      end_line: req.query.end_line || null,
      max_lines: req.query.max_lines || 500,
      config
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/fs/write', async (req, res) => {
  try {
    const { path: targetPath, content } = req.body;
    const result = await fileTools.writeFile({
      path: targetPath,
      content,
      mode: 'overwrite',
      config
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/cmd', async (req, res) => {
  try {
    const { command, cwd, shell } = req.body;
    const result = await cmdTools.executeCommand({
      command,
      cwd,
      shell,
      config
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Start Server
const PORT = process.env.PORT || config.port || 3800;
const autoTunnel = process.argv.includes('--tunnel') || process.env.AUTO_TUNNEL === 'true' || config.tunnelAutoStart === true || process.argv.includes('-t');

tunnelManager.on('status', (st) => {
  if (st.status === 'running' && st.url) {
    try {
      fs.writeFileSync(path.join(__dirname, '..', '.tunnel_info'), JSON.stringify({
        url: `${st.url}/sse`,
        token: config.bearerToken,
        updatedAt: new Date().toISOString()
      }, null, 2));
    } catch (e) {}

    console.log(`\n------------------------------------------------------------`);
    console.log(`🟢 ТУННЕЛЬ АКТИВЕН!`);
    console.log(`------------------------------------------------------------`);
    console.log(`📡 URL ДЛЯ ПОДКЛЮЧЕНИЯ (MCP SERVER URL):`);
    console.log(`${st.url}/sse`);
    console.log(`------------------------------------------------------------`);
    console.log(`🔑 КЛЮЧ ДОСТУПА (BEARER TOKEN):`);
    console.log(`${config.bearerToken}`);
    console.log(`------------------------------------------------------------\n`);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n=============================================================================`);
  console.log(`🚀 Remote MCP Hub Server (Linux VPS Edition) on port ${PORT}`);
  console.log(`🌐 Web UI Dashboard: http://0.0.0.0:${PORT} (или http://<IP_СЕРВЕРА>:${PORT})`);
  console.log(`🔑 Bearer Token: ${config.bearerToken}`);
  console.log(`📡 Local SSE Endpoint: http://localhost:${PORT}/sse`);
  console.log(`=============================================================================\n`);

  if (autoTunnel) {
    console.log(`[*] Запуск Cloudflare Tunnel для удаленного доступа...`);
    tunnelManager.start(PORT).catch(err => console.error('[Tunnel Error]:', err.message));
  } else {
    console.log(`💡 Подсказка: для автоматического запуска туннеля используйте: node src/server.js --tunnel\n`);
  }
});

process.on('SIGINT', async () => {
  console.log('\nGracefully shutting down...');
  await tunnelManager.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\nGracefully shutting down (SIGTERM)...');
  await tunnelManager.stop();
  process.exit(0);
});
