// 桌面 Agent：托管真实 PTY，多会话（=多 tab），把输出推到 Relay，把手机按键写回 PTY
import os from 'node:os';
import { spawn } from 'node-pty';
import WebSocket from 'ws';

const RELAY = process.env.RELAY || 'ws://localhost:8080/ws';
const TOKEN = process.env.TOKEN || 'demo';                 // 账号 token，手机用同一个登录
const DEVICE = process.env.DEVICE || os.hostname();
const SHELL = process.env.SHELL || (os.platform() === 'win32' ? 'powershell.exe' : 'bash');
const INITIAL = Number(process.env.SESSIONS || 2);          // 启动时开几个终端

const sessions = new Map(); // id -> { pty, title, cwd, cols, rows }
let ws = null;
let seq = 0;

const send = (obj) => { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); };
const meta = (s) => ({ id: s.id, title: s.title, cwd: s.cwd, cols: s.cols, rows: s.rows });
const pushSessions = () => send({ t: 'sessions', sessions: [...sessions.values()].map(meta) });

function createSession({ shell = SHELL, cwd = os.homedir(), cols = 100, rows = 30 } = {}) {
  const id = `s${++seq}`;
  const pty = spawn(shell, [], { name: 'xterm-color', cols, rows, cwd, env: process.env });
  const s = { id, pty, title: shell.split('/').pop(), cwd, cols, rows };
  sessions.set(id, s);

  pty.onData((data) => {
    send({ t: 'out', session: id, data: Buffer.from(data, 'utf8').toString('base64') });
  });
  pty.onExit(({ exitCode }) => {
    sessions.delete(id);
    send({ t: 'exit', session: id, code: exitCode });
    pushSessions();
  });

  console.log(`[agent] + session ${id} (${shell})`);
  pushSessions();
  return s;
}

function connect() {
  const url = `${RELAY}?token=${encodeURIComponent(TOKEN)}&role=agent&device=${encodeURIComponent(DEVICE)}`;
  ws = new WebSocket(url);

  ws.on('open', () => {
    console.log(`[agent] connected to relay as "${TOKEN}" (${DEVICE})`);
    send({ t: 'hello', device: DEVICE, sessions: [...sessions.values()].map(meta) });
  });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const s = m.session && sessions.get(m.session);
    switch (m.t) {
      case 'in':
        if (s) s.pty.write(Buffer.from(m.data, 'base64').toString('utf8'));
        break;
      case 'resize':
        if (s) { s.cols = m.cols; s.rows = m.rows; try { s.pty.resize(m.cols, m.rows); } catch {} }
        break;
      case 'create':
        createSession({ shell: m.shell, cwd: m.cwd });
        break;
      case 'kill':
        if (s) s.pty.kill();
        break;
    }
  });

  ws.on('close', () => { console.log('[agent] relay closed, reconnecting in 2s'); setTimeout(connect, 2000); });
  ws.on('error', (e) => console.error('[agent] ws error:', e.message));
}

for (let i = 0; i < INITIAL; i++) createSession();
connect();
