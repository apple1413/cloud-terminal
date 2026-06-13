// 桌面渲染：多标签 xterm.js，本地直连 PTY(经 IPC)，零延迟
const { Terminal } = window;
const { FitAddon } = window.FitAddon;

const tabsEl = document.getElementById('tabs');
const termsEl = document.getElementById('terms');
const terms = new Map(); // id -> { term, fit, el }
let active = null;

function b64ToStr(b) { return decodeURIComponent(escape(atob(b))); }

function mountTerm(s) {
  if (terms.has(s.id)) return terms.get(s.id);
  const el = document.createElement('div');
  el.className = 'term';
  termsEl.appendChild(el);
  const term = new Terminal({ fontSize: 13, cursorBlink: true, theme: { background: '#1e1e1e' } });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  term.onData((data) => window.ct.input(s.id, data)); // 本地按键 → PTY
  const entry = { term, fit, el };
  terms.set(s.id, entry);
  return entry;
}

function syncResize(id) {
  const e = terms.get(id); if (!e || e.el.style.display === 'none') return;
  try { e.fit.fit(); window.ct.resize(id, e.term.cols, e.term.rows); } catch {}
}

function setActive(id) {
  active = id;
  for (const [sid, e] of terms) e.el.classList.toggle('active', sid === id);
  for (const t of tabsEl.children) t.classList.toggle('active', t.dataset.id === id);
  const e = terms.get(id);
  if (e) { e.term.focus(); syncResize(id); }
}

function renderTabs(list) {
  tabsEl.innerHTML = '';
  for (const s of list) {
    const t = document.createElement('div');
    t.className = 'tab'; t.dataset.id = s.id;
    t.innerHTML = `<span>${s.title} · ${s.id}</span><span class="x">✕</span>`;
    t.querySelector('span').onclick = () => setActive(s.id);
    t.onclick = (ev) => { if (!ev.target.classList.contains('x')) setActive(s.id); };
    t.querySelector('.x').onclick = (ev) => { ev.stopPropagation(); window.ct.killSession(s.id); };
    tabsEl.appendChild(t);
  }
  for (const id of [...terms.keys()]) if (!list.find((s) => s.id === id)) {
    terms.get(id).el.remove(); terms.get(id).term.dispose(); terms.delete(id);
  }
  list.forEach(mountTerm);
  if (!active || !list.find((s) => s.id === active)) setActive(list[0]?.id);
  else setActive(active);
}

window.ct.onOutput(({ id, data }) => terms.get(id)?.term.write(b64ToStr(data)));
window.ct.onSessions((list) => renderTabs(list));
window.ct.onExit(({ id }) => {/* sessions 列表会随后刷新 */});

document.getElementById('new').onclick = () => window.ct.createSession();
window.addEventListener('resize', () => active && syncResize(active));

function renderTunnels(list) {
  const el = document.getElementById('cloud');
  const t = list.length ? `🌐 本地服务: ${list.map((x) => x.port).join(' ')}（手机可预览）` : '🌐 未检测到本地服务';
  el.dataset.tun = t;
  el.innerHTML = `${el.dataset.base || ''} · <span style="color:#dcdcaa">${t}</span>`;
}

(async () => {
  const info = await window.ct.cloudInfo();
  const cloud = document.getElementById('cloud');
  cloud.dataset.base = `☁ 账号 <b>${info.token}</b>`;
  renderTabs(await window.ct.listSessions());
  renderTunnels(await window.ct.listTunnels());
  window.ct.onTunnels(renderTunnels);
})();
