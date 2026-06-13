// 桌面终端 App 主进程：托管 node-pty 多会话；本地渲染(IPC) + 云端镜像(WS) 共写同一 PTY
import { app, BrowserWindow, ipcMain } from 'electron';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node-pty';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RELAY = process.env.RELAY || 'ws://localhost:8080/ws';
const TOKEN = process.env.TOKEN || 'demo';                 // 账号 token，手机用同一个登录
const DEVICE = process.env.DEVICE || os.hostname();
const DEFAULT_SHELL = process.env.SHELL || (os.platform() === 'win32' ? 'powershell.exe' : 'bash');

const sessions = new Map(); // id -> { pty, title, cwd, cols, rows }
const inflight = new Map(); // reqId -> http.ClientRequest（隧道请求）
let win = null;
let ws = null;
let seq = 0;
let tunnels = []; // [{ port, name }] 本地监听端口

// 候选探测端口（常见 dev server）+ 环境变量手动指定
const CANDIDATE_PORTS = [3000, 3001, 3002, 4173, 4200, 4321, 5000, 5050, 5173, 5174, 8000, 8081, 8787, 9000];
const EXTRA_PORTS = (process.env.TUNNEL_PORTS || '').split(',').map(Number).filter(Boolean);

const meta = (s) => ({ id: s.id, title: s.title, cwd: s.cwd, cols: s.cols, rows: s.rows });
const sendRelay = (o) => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); };
const sendWin = (ch, o) => { if (win && !win.isDestroyed()) win.webContents.send(ch, o); };

function pushSessions() {
  const list = [...sessions.values()].map(meta);
  sendWin('sessions', list);                 // 通知本地界面
  sendRelay({ t: 'sessions', sessions: list }); // 通知云端→手机
}

// 输出同时扇出给：本地界面 + 云端手机
function fanoutOutput(id, data) {
  const b64 = Buffer.from(data, 'utf8').toString('base64');
  sendWin('output', { id, data: b64 });
  sendRelay({ t: 'out', session: id, data: b64 });
}

function createSession({ shell = DEFAULT_SHELL, cwd = os.homedir(), cols = 100, rows = 30 } = {}) {
  const id = `s${++seq}`;
  const pty = spawn(shell, [], { name: 'xterm-256color', cols, rows, cwd, env: process.env });
  const s = { id, pty, title: shell.split('/').pop(), cwd, cols, rows };
  sessions.set(id, s);
  pty.onData((d) => fanoutOutput(id, d));
  pty.onExit(({ exitCode }) => {
    sessions.delete(id);
    sendWin('exit', { id, code: exitCode });
    sendRelay({ t: 'exit', session: id, code: exitCode });
    pushSessions();
  });
  pushSessions();
  return s;
}

// 任意一端的输入/尺寸/开关都走这套统一处理（本地 IPC 与云端 WS 共用）
function onInput(id, data) { const s = sessions.get(id); if (s) s.pty.write(data); }
function onResize(id, cols, rows) {
  const s = sessions.get(id);
  if (s) { s.cols = cols; s.rows = rows; try { s.pty.resize(cols, rows); } catch {} }
}

// ---- 本地端口隧道：手机经 relay 访问本机 dev server ----
function probePort(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port, timeout: 300 });
    sock.on('connect', () => { sock.destroy(); resolve(true); });
    sock.on('error', () => resolve(false));
    sock.on('timeout', () => { sock.destroy(); resolve(false); });
  });
}

async function detectTunnels() {
  const ports = [...new Set([...CANDIDATE_PORTS, ...EXTRA_PORTS])];
  const live = [];
  for (const port of ports) if (await probePort(port)) live.push({ port, name: `localhost:${port}` });
  const changed = JSON.stringify(live) !== JSON.stringify(tunnels);
  tunnels = live;
  if (changed) { sendRelay({ t: 'tunnels', tunnels }); sendWin('tunnels', tunnels); }
}

// 收到手机的隧道请求 → 代理到本机 127.0.0.1:port，流式回传
function onTunnelReq(m) {
  const headers = { ...m.headers, host: `localhost:${m.port}` }; // 改写 Host，过 dev server 校验
  const preq = http.request({ host: '127.0.0.1', port: m.port, method: m.method, path: m.path, headers }, (pres) => {
    sendRelay({ t: 'tunnel.res', reqId: m.reqId, status: pres.statusCode, headers: pres.headers });
    pres.on('data', (d) => sendRelay({ t: 'tunnel.resdata', reqId: m.reqId, data: d.toString('base64') }));
    pres.on('end', () => { sendRelay({ t: 'tunnel.resend', reqId: m.reqId }); inflight.delete(m.reqId); });
  });
  preq.on('error', () => { sendRelay({ t: 'tunnel.error', reqId: m.reqId }); inflight.delete(m.reqId); });
  inflight.set(m.reqId, preq);
}

// ---- 云端 Relay 连接（让手机能镜像）----
function connectRelay() {
  const url = `${RELAY}?token=${encodeURIComponent(TOKEN)}&role=agent&device=${encodeURIComponent(DEVICE)}`;
  ws = new WebSocket(url);
  ws.on('open', () => sendRelay({ t: 'hello', device: DEVICE, sessions: [...sessions.values()].map(meta), tunnels }));
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    switch (m.t) {
      case 'in': onInput(m.session, Buffer.from(m.data, 'base64').toString('utf8')); break;
      case 'resize': onResize(m.session, m.cols, m.rows); break;
      case 'create': createSession({ shell: m.shell, cwd: m.cwd }); break;
      case 'kill': sessions.get(m.session)?.pty.kill(); break;
      case 'tunnel.req': onTunnelReq(m); break;
      case 'tunnel.reqdata': inflight.get(m.reqId)?.write(Buffer.from(m.data, 'base64')); break;
      case 'tunnel.reqend': inflight.get(m.reqId)?.end(); break;
      case 'tunnel.abort': { const r = inflight.get(m.reqId); if (r) { r.destroy(); inflight.delete(m.reqId); } break; }
    }
  });
  ws.on('close', () => setTimeout(connectRelay, 2000));
  ws.on('error', () => {});
}

// ---- 本地界面 IPC ----
ipcMain.handle('session-list', () => [...sessions.values()].map(meta));
ipcMain.handle('session-create', (_e, opts) => meta(createSession(opts || {})));
ipcMain.on('session-input', (_e, { id, data }) => onInput(id, data));
ipcMain.on('session-resize', (_e, { id, cols, rows }) => onResize(id, cols, rows));
ipcMain.on('session-kill', (_e, { id }) => sessions.get(id)?.pty.kill());
ipcMain.handle('cloud-info', () => ({ token: TOKEN, relay: RELAY, device: DEVICE }));
ipcMain.handle('tunnel-list', () => tunnels);

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 700, title: 'Cloud Terminal',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createSession();
  createSession();
  connectRelay();
  createWindow();
  detectTunnels();
  setInterval(detectTunnels, 4000); // 周期探测本地端口变化
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { for (const s of sessions.values()) s.pty.kill(); app.quit(); });
