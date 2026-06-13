// 手机端：登录账号 → 列出电脑会话 → attach 镜像显示 + 输入回传
const { Terminal } = window;
const { FitAddon } = window.FitAddon;

const $ = (id) => document.getElementById(id);
const strToB64 = (s) => btoa(unescape(encodeURIComponent(s)));
const b64ToStr = (b) => decodeURIComponent(escape(atob(b)));

let ws = null, token = '', current = null, ctrlArmed = false, tunnels = [];
const term = new Terminal({ fontSize: 14, cursorBlink: true, theme: { background: '#1e1e1e' } });
const fit = new FitAddon();
term.loadAddon(fit);

function send(o) { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); }

// 本地按键 → 转发给电脑 PTY
term.onData((data) => { if (current) send({ t: 'in', session: current, data: strToB64(data) }); });

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}&role=client`);
  ws.onopen = () => { $('status').textContent = '已连接'; send({ t: 'hello' }); };
  ws.onclose = () => { $('status').textContent = '断开，重连中…'; setTimeout(connect, 1500); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'sessions') { tunnels = m.tunnels || []; renderTunnels(); return renderSessions(m.sessions, m.agentOnline); }
    if (m.t === 'snapshot' && m.session === current) { term.reset(); if (m.data) term.write(b64ToStr(m.data)); }
    if (m.t === 'out' && m.session === current) term.write(b64ToStr(m.data));
    if (m.t === 'exit' && m.session === current) term.writeln('\r\n\x1b[33m[会话已结束]\x1b[0m');
  };
}

function attach(id) {
  if (current) send({ t: 'detach', session: current });
  current = id;
  term.reset();
  send({ t: 'attach', session: id });
  for (const el of $('top').querySelectorAll('.sess')) el.classList.toggle('active', el.dataset.id === id);
  setTimeout(() => { fit.fit(); send({ t: 'resize', session: id, cols: term.cols, rows: term.rows }); }, 50);
}

function renderSessions(list, agentOnline) {
  const top = $('top');
  top.innerHTML = `<span class="s" id="status">${agentOnline ? '电脑在线' : '电脑离线'} · ${list.length} 个终端</span>`;
  for (const s of list) {
    const el = document.createElement('div');
    el.className = 'sess'; el.dataset.id = s.id;
    el.textContent = `${s.title} · ${s.id}`;
    el.onclick = () => attach(s.id);
    if (s.id === current) el.classList.add('active');
    top.appendChild(el);
  }
  if (!current && list[0]) attach(list[0].id);
  if (current && !list.find((s) => s.id === current)) { current = null; if (list[0]) attach(list[0].id); }
}

// 移动端快捷键工具条（虚拟键盘没有的特殊键）
const KEYS = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl', null], ['^C', '\x03'], ['^D', '\x04'],
  ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['Enter', '\r'],
];
function sendKey(seq) { if (current) send({ t: 'in', session: current, data: strToB64(seq) }); }
function buildKeys() {
  const bar = $('keys');
  for (const [label, seq] of KEYS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      if (seq === null) { ctrlArmed = !ctrlArmed; b.classList.toggle('on', ctrlArmed); return; }
      sendKey(seq);
    };
    bar.appendChild(b);
  }
  // Ctrl 粘滞：按下后下一个字母变 Ctrl 组合
  term.attachCustomKeyEventHandler((e) => {
    if (ctrlArmed && e.type === 'keydown' && /^[a-zA-Z]$/.test(e.key)) {
      sendKey(String.fromCharCode(e.key.toLowerCase().charCodeAt(0) - 96));
      ctrlArmed = false;
      document.querySelectorAll('#keys button.on').forEach((x) => x.classList.remove('on'));
      return false;
    }
    return true;
  });
}

// ---- 浏览器视图：本地端口隧道 ----
function renderTunnels() {
  const list = $('tunlist');
  list.innerHTML = '';
  $('empty').style.display = tunnels.length ? 'none' : 'block';
  for (const t of tunnels) {
    const row = document.createElement('div');
    row.className = 'tun';
    row.innerHTML = `<span>● <b>:${t.port}</b> ${t.name || ''}</span>`;
    const btn = document.createElement('button');
    btn.textContent = '打开';
    btn.onclick = () => openTunnel(t.port);
    row.appendChild(btn);
    list.appendChild(row);
  }
}
function openTunnel(port) {
  const src = `/t/${encodeURIComponent(token)}/${port}/`;
  $('frame').src = src;
  $('frame').style.display = 'block';
  $('tunlist').style.display = 'none';
  $('manual').style.display = 'none';
  $('empty').style.display = 'none';
  $('addr').textContent = `localhost:${port}`;
}
function closeTunnel() {
  $('frame').style.display = 'none';
  $('frame').src = 'about:blank';
  $('tunlist').style.display = 'flex';
  $('manual').style.display = 'flex';
  $('addr').textContent = '本地服务';
  renderTunnels();
}
$('mopen').onclick = () => { const p = parseInt($('mport').value, 10); if (p > 0 && p < 65536) openTunnel(p); };
$('mport').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('mopen').click(); });
$('bback').onclick = closeTunnel;
$('breload').onclick = () => { if ($('frame').src && $('frame').src !== 'about:blank') $('frame').contentWindow.location.reload(); };

// ---- 底部 tab 切换 ----
for (const t of document.querySelectorAll('#nav .t')) {
  t.onclick = () => {
    for (const x of document.querySelectorAll('#nav .t')) x.classList.toggle('active', x === t);
    for (const v of document.querySelectorAll('.view')) v.classList.remove('active');
    $('view-' + t.dataset.v).classList.add('active');
    if (t.dataset.v === 'term' && current) setTimeout(() => { fit.fit(); send({ t: 'resize', session: current, cols: term.cols, rows: term.rows }); }, 30);
  };
}

$('go').onclick = () => {
  token = $('token').value.trim() || 'demo';
  localStorage.setItem('ct_token', token);
  $('login').style.display = 'none';
  $('app').style.display = 'flex';
  term.open($('term'));
  fit.fit();
  buildKeys();
  connect();
};
$('token').value = localStorage.getItem('ct_token') || '';
window.addEventListener('resize', () => { if (current) { fit.fit(); send({ t: 'resize', session: current, cols: term.cols, rows: term.rows }); } });
