# Cloud Terminal

> Your terminal, everywhere. Watch and control your computer's terminals — and preview your local dev projects — from your phone, over the internet.

**Cloud Terminal** mirrors the terminals running on your computer to your phone (or any browser). Commands always execute on your computer's real shell; your phone is just a remote screen + keyboard. It also tunnels your local dev servers (`localhost:3000`, Vite, etc.) so you can preview in-progress projects on your phone — no same-WiFi, no port forwarding, no public IP required.

中文说明见 [下方](#中文).

![Cloud Terminal desktop running Claude Code](docs/images/cloud-terminal-desktop.png)

---

## The problem / 痛点

You're running something long on your machine — a build, a test suite, a training job, an AI coding agent (Claude Code, etc.) — and you walk away from your desk. Now you can't:

- **See how it's going.** Did the build finish? Did it error? Is the agent waiting for input?
- **Nudge it.** It's stuck on a `Y/n` prompt, or you want to fire off one more command — but you're not at the keyboard.
- **Show your work.** You built a web page locally on `localhost:3000` and want to check it on a real phone — but the phone isn't on the same network.

Existing tools each solve only part of this:

| | Mirror desktop terminals | Login → auto-discover *my* devices & sessions | Multi-tab session list | Preview local dev server | E2E encryption | Not tied to one terminal app |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Warp Remote Control | ✅ | partial | partial | ❌ | ❌ | ❌ |
| sshx | ✅ | ❌ | ❌ | ❌ | ✅ | ✅ |
| tmate / upterm | ✅ | ❌ | ❌ | ❌ | SSH | partial |
| ngrok / cloudflared | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| **Cloud Terminal** | ✅ | ✅ | ✅ | ✅ | 🚧 planned | ✅ |

No single tool gives you **"log in once → see all my computer's terminals → operate any of them → and preview my local projects"** — in one app, over the open internet. That's the gap Cloud Terminal fills.

## The solution / 解决方案

A thin three-tier system where **the shell only ever runs on your computer**:

```
  Desktop App (the source of truth)            Cloud Relay              Phone / Browser
 ┌──────────────────────────────┐            ┌──────────┐            ┌──────────────┐
 │  Tab1  Tab2  Tab3  (node-pty) │            │          │            │  Terminal    │
 │     │                         │            │ account  │            │  (xterm.js)  │
 │  ┌──┴───┐  rendered locally   │            │ session  │            │              │
 │  │ PTY  │  (zero latency)     │──mirror───▶│ registry │◀──login───▶│  Browser tab │
 │  └──┬───┘                     │  ws + http │ + relay  │  ws + http │  (iframe)    │
 │  localhost:3000 (dev server)  │            │          │            │              │
 └──────────────────────────────┘            └──────────┘            └──────────────┘
   You work here, full speed.        Rendezvous: both sides         Mirror + input.
   Works offline if cloud is down.   dial OUT, so NAT/firewall       Same view, can type.
                                      is traversed automatically.
```

- **Mirror model.** Desktop and phone view the *same* PTY sessions and both can type. Output is identical on both sides because there is only one real PTY, on your computer.
- **NAT traversal for free.** Both the desktop and the phone make *outbound* connections to the relay, so neither needs a public IP or port forwarding — the same trick tmate/sshx/ngrok use.
- **Local port tunneling.** The desktop detects your running dev servers and proxies them through the relay, so your phone can open `localhost:3000` as a real web page.
- **Cloud is additive, not required.** The desktop renders straight from its local PTY (zero latency) and keeps working even if the relay is down — the cloud only exists to reach the phone.

## Features

- 🖥️ **Multi-tab desktop terminal** (Electron + xterm.js + node-pty)
- 📱 **Phone mirror** — log in with the same account, see every terminal, attach to any, type into it
- 🔁 **Symmetric input** — desktop and phone share the same sessions live
- 📸 **Mid-session attach** — join late and instantly get the current screen (scrollback snapshot)
- 🌐 **Local dev preview** — tunnel `localhost:<port>` to your phone's in-app browser; auto-detect + manual port entry
- 🤖 **Works with TUIs** — `claude`, `top`, `vim` render correctly; mobile key bar for `Esc` / `Ctrl` / arrows
- ♻️ **Auto-reconnect**, desktop-offline indication

## Architecture

| Package | What it is |
|---|---|
| [`desktop/`](desktop/) | Electron multi-tab terminal. Hosts `node-pty` sessions, renders locally, mirrors to the relay, and proxies local ports. |
| [`relay/`](relay/) | Cloud relay: WebSocket message relay + per-account session registry + scrollback buffer + HTTP tunnel + serves the phone web client. |
| [`web/`](web/) | Phone/browser client: xterm.js terminal + in-app browser for local-port preview. |
| [`agent/`](agent/) | Optional headless agent (forward-only, no GUI). |
| [`PROTOCOL.md`](PROTOCOL.md) | Wire protocol (WebSocket + JSON, terminal bytes base64). |

## Quick start

```bash
# 1. Relay (run on a public server for cross-internet use; localhost for a quick try)
cd relay && npm install && PORT=8080 node server.js

# 2. Desktop terminal app
cd desktop && npm install && npm run rebuild   # rebuild adapts node-pty to Electron
RELAY=ws://<relay-host>:8080/ws TOKEN=myaccount npm start

# 3. Phone / another browser
#    Open http://<relay-host>:8080  →  log in with the same TOKEN (myaccount)
```

Environment variables for the desktop app:

| Var | Default | Meaning |
|---|---|---|
| `TOKEN` | `demo` | Account id (phone logs in with the same value) |
| `RELAY` | `ws://localhost:8080/ws` | Relay WebSocket URL |
| `DEVICE` | hostname | Device label |
| `TUNNEL_PORTS` | — | Extra local ports to expose, e.g. `3000,8888` |

## Security

> ⚠️ **This is an MVP. The current auth is a plaintext token over plain HTTP/WS — for local testing only.** Anyone who learns your token can run commands on your computer. Do **not** expose it to the public internet as-is.

Hardening on the roadmap is mandatory before real use:

- **TLS** (terminate at a reverse proxy / use `wss://` + `https://`)
- **Real account login** + **device pairing** (scan a QR on the desktop to bind a phone)
- **End-to-end encryption** — the relay should only ever see ciphertext, so it cannot read your terminals
- Per-tunnel access control (a tunneled `localhost:3000` must sit behind auth, not just an obscure URL)

Security is the product's lifeline, not a feature — see the roadmap.

## Roadmap

- [x] M0 — Cross-internet terminal mirror (desktop ↔ relay ↔ phone)
- [x] Local-port tunneling + phone in-app browser
- [ ] TLS + account login + QR device pairing
- [ ] Wildcard-subdomain tunnels (full SPA support: fixes root-absolute asset paths)
- [ ] HMR/WebSocket pass-through (live reload in the phone preview)
- [ ] End-to-end encryption
- [ ] Persistent scrollback, multi-computer, push notifications
- [ ] Native mobile apps

### Known limitations (by design, for now)

- Path-based tunnels (`/t/<token>/<port>/`) work for simple/relative-path apps; **root-absolute** asset paths (`/assets/x.js`) in SPAs need the wildcard-subdomain mode (planned).
- Dev-server HMR (live reload) is not tunneled yet.

## Contributing

Issues and PRs welcome. This is early — the protocol and architecture may change.

## License

[MIT](LICENSE)

---

## 中文

**Cloud Terminal** 把你电脑上正在运行的终端镜像到手机（或任意浏览器）。命令始终在你电脑的真实 shell 上执行，手机只是一块远程的屏幕 + 键盘。它还能把你本地的开发服务（`localhost:3000`、Vite 等）通过中继隧道出去，让你在手机上预览正在开发的项目——**无需同一 WiFi、无需端口映射、无需公网 IP**。

### 痛点

你在电脑上跑着长任务（构建、测试、训练、AI 编程 agent 如 Claude Code），人一离开工位就：看不到进度、无法在它卡在 `Y/n` 时敲一下让它继续、也没法把本地 `localhost:3000` 的页面拿到真手机上看。现有工具（Warp / sshx / tmate / ngrok）各自只解决一部分——**没有一个能做到「登录一次 → 看到我电脑所有终端 → 操作任意一个 → 还能预览本地项目」**。

### 解决方案

三层瘦客户端架构，**shell 永远只在你电脑上跑**：桌面是主界面（本地直连 PTY，零延迟，断网也能用）；云端中继只做账号归集与转发；手机镜像显示并可输入。桌面和手机都是**主动向外连**中继，所以天然穿透 NAT/防火墙。本地端口隧道让手机能直接打开你电脑的 dev server。

### 运行

见上方 [Quick start](#quick-start)。`relay/` 部署到公网服务器即可跨互联网使用。

### 安全提醒

当前为 MVP，**明文 token + 裸 HTTP，仅供本地测试，切勿直接暴露公网**。正式使用前必须上 TLS + 账号登录 + 扫码配对 + 端到端加密（见 Roadmap）。

许可证：[MIT](LICENSE)。
