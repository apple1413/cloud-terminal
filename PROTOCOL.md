# 协议 v0 (MVP)

传输：WebSocket，JSON 文本帧。所有终端字节用 base64 放在 `data` 字段（兼容二进制/ANSI）。

连接：`ws://<relay>/ws?token=<账号token>&role=agent|client&device=<可选名>`
- `token` 决定归属哪个账号（room key）。MVP 里 token 即账号 id，后续换 JWT。
- `role=agent`：桌面端，托管真实 PTY。
- `role=client`：手机/浏览器，只显示+输入。

## Agent → Relay
| t | 字段 | 说明 |
|---|---|---|
| `hello` | `device`, `sessions[]` | 上线，附带当前会话列表 |
| `sessions` | `sessions[]` | 会话列表变化（开/关 tab） |
| `out` | `session`, `data(b64)` | 某会话 PTY 输出 |
| `exit` | `session`, `code` | 某会话结束 |

`sessions[]` 元素：`{ id, title, cwd, cols, rows }`

## Relay → Agent
| t | 字段 | 说明 |
|---|---|---|
| `in` | `session`, `data(b64)` | 来自手机的按键，写入 PTY |
| `resize` | `session`, `cols`, `rows` | 调整 PTY 尺寸 |
| `create` | `shell?`, `cwd?` | 新开一个会话（手机也能开 tab） |
| `kill` | `session` | 结束某会话 |

## Client ↔ Relay
| 方向 | t | 字段 | 说明 |
|---|---|---|---|
| C→R | `hello` | — | 上线，Relay 回 `sessions` |
| R→C | `sessions` | `sessions[]`, `agentOnline` | 会话列表 / 桌面在线状态 |
| C→R | `attach` | `session` | 订阅某会话，Relay 回 `snapshot` 后续推 `out` |
| R→C | `snapshot` | `session`, `data(b64)` | 当前滚屏缓存（让半路接入也能看到现状） |
| R→C | `out` | `session`, `data(b64)` | 增量输出 |
| C→R | `detach` | `session` | 取消订阅 |
| C→R | `in` | `session`, `data(b64)` | 按键，转发给 Agent |
| C→R | `resize` | `session`, `cols`, `rows` | 转发给 Agent（镜像模式可忽略） |
| C→R | `create`/`kill` | … | 转发给 Agent |
| R→C | `exit` | `session`, `code` | 会话结束 |

## 后续升级位
- token → JWT + 设备配对（扫码）
- Relay 缓存的 `out`/`in` 改为密文（E2E：配对时交换密钥，Relay 看不到明文）
- snapshot 从「回放字节缓冲」升级为 headless 终端 serialize（@xterm/headless + SerializeAddon），更精确
