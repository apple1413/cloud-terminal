// 云端中继：WS 中继(终端) + 账号会话注册表 + 滚屏缓存 + HTTP 隧道(本地端口预览) + 静态托管 web
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(__dirname, '..', 'web');
const PORT = process.env.PORT || 8080;
const BUFFER_CAP = 128 * 1024; // 每会话滚屏缓存上限（字节）

// users: token -> { agent, device, clients:Set, sessions:Map, buffers:Map, tunnels:[] }
const users = new Map();
function getUser(token) {
  let u = users.get(token);
  if (!u) {
    u = { agent: null, device: null, clients: new Set(), sessions: new Map(), buffers: new Map(), tunnels: [] };
    users.set(token, u);
  }
  return u;
}

const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };

function broadcastSessions(u) {
  const payload = { t: 'sessions', sessions: [...u.sessions.values()], agentOnline: !!u.agent, tunnels: u.tunnels };
  for (const c of u.clients) send(c, payload);
}

function appendBuffer(u, session, buf) {
  let b = u.buffers.get(session) || Buffer.alloc(0);
  b = Buffer.concat([b, buf]);
  if (b.length > BUFFER_CAP) b = b.subarray(b.length - BUFFER_CAP);
  u.buffers.set(session, b);
}

// ---- HTTP 隧道：/t/<token>/<port>/<rest> → 对应账号 agent → localhost:port ----
const pendingHttp = new Map(); // reqId -> res
let httpSeq = 0;
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);
const filterHeaders = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !HOP.has(k.toLowerCase())));

function handleTunnel(req, res, token, port, restPath) {
  const u = users.get(token);
  if (!u || !u.agent) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('电脑离线或未分享该端口'); }
  const reqId = `r${++httpSeq}`;
  pendingHttp.set(reqId, res);
  res.on('close', () => { if (pendingHttp.delete(reqId)) send(u.agent, { t: 'tunnel.abort', reqId }); });
  send(u.agent, { t: 'tunnel.req', reqId, port: Number(port), method: req.method, path: restPath, headers: filterHeaders(req.headers) });
  req.on('data', (chunk) => send(u.agent, { t: 'tunnel.reqdata', reqId, data: chunk.toString('base64') }));
  req.on('end', () => send(u.agent, { t: 'tunnel.reqend', reqId }));
  req.on('error', () => { pendingHttp.delete(reqId); });
}

// ---- HTTP：隧道优先，其余托管 web/ 静态 ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const httpServer = http.createServer((req, res) => {
  const url = req.url || '/';
  // 隧道路由：/t/<token>/<port>/<rest...>
  const tm = url.match(/^\/t\/([^/]+)\/(\d+)(\/[^?]*|\/?)?(\?.*)?$/);
  if (tm) {
    const token = decodeURIComponent(tm[1]);
    const port = tm[2];
    const rest = (tm[3] && tm[3] !== '/' ? tm[3] : '/') + (tm[4] || '');
    return handleTunnel(req, res, token, port, rest);
  }
  // 静态
  let p = decodeURIComponent(url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(WEB_DIR, path.normalize(p));
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

// ---- WebSocket（终端控制面 + 隧道响应回程）----
const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const token = q.get('token');
  const role = q.get('role');
  if (!token || !['agent', 'client'].includes(role)) { ws.close(1008, 'bad auth'); return; }
  const u = getUser(token);
  ws._role = role; ws._token = token;

  if (role === 'agent') {
    u.agent = ws;
    u.device = q.get('device') || 'desktop';
    console.log(`[agent] online: ${token} (${u.device})`);
    broadcastSessions(u);
  } else {
    u.clients.add(ws);
    console.log(`[client] online: ${token} (${u.clients.size} total)`);
    send(ws, { t: 'sessions', sessions: [...u.sessions.values()], agentOnline: !!u.agent, tunnels: u.tunnels });
  }

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (role === 'agent') {
      switch (m.t) {
        case 'hello':
        case 'sessions':
          u.sessions = new Map((m.sessions || []).map(s => [s.id, s]));
          for (const id of [...u.buffers.keys()]) if (!u.sessions.has(id)) u.buffers.delete(id);
          if (m.tunnels) u.tunnels = m.tunnels;
          broadcastSessions(u);
          break;
        case 'tunnels':
          u.tunnels = m.tunnels || [];
          broadcastSessions(u);
          break;
        case 'out': {
          appendBuffer(u, m.session, Buffer.from(m.data, 'base64'));
          for (const c of u.clients) if (c._subs?.has(m.session)) send(c, m);
          break;
        }
        case 'exit':
          u.buffers.delete(m.session);
          for (const c of u.clients) send(c, m);
          break;
        // 隧道响应回程
        case 'tunnel.res': { const r = pendingHttp.get(m.reqId); if (r) r.writeHead(m.status, filterHeaders(m.headers || {})); break; }
        case 'tunnel.resdata': { const r = pendingHttp.get(m.reqId); if (r) r.write(Buffer.from(m.data, 'base64')); break; }
        case 'tunnel.resend': { const r = pendingHttp.get(m.reqId); if (r) { r.end(); pendingHttp.delete(m.reqId); } break; }
        case 'tunnel.error': { const r = pendingHttp.get(m.reqId); if (r) { try { r.writeHead(502); } catch {} r.end('tunnel error'); pendingHttp.delete(m.reqId); } break; }
      }
    } else { // client
      switch (m.t) {
        case 'attach': {
          (ws._subs ||= new Set()).add(m.session);
          const b = u.buffers.get(m.session);
          send(ws, { t: 'snapshot', session: m.session, data: b ? b.toString('base64') : '' });
          break;
        }
        case 'detach': ws._subs?.delete(m.session); break;
        case 'in': case 'resize': case 'create': case 'kill':
          send(u.agent, m); break;
      }
    }
  });

  ws.on('close', () => {
    if (role === 'agent') {
      if (u.agent === ws) { u.agent = null; u.tunnels = []; }
      console.log(`[agent] offline: ${token}`);
      broadcastSessions(u);
    } else {
      u.clients.delete(ws);
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`relay on http://localhost:${PORT}  (ws + 隧道 /t/<token>/<port>/)`);
});
