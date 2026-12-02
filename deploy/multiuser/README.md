# 金乌多用户部署（登录 + 数据隔离）

本目录包含金乌多用户服务器部署的全部资产。架构：

```
浏览器
  │
  ▼
┌───────────────────────────────────────────────┐
│ JW 网关 (python -m jw.multiuser)              │
│  · OIDC 登录跳转/回调、会话 Cookie            │
│  · 每用户进程监管（按需拉起/空闲回收）          │
│  · 流式反向代理                                │
└───┬──────────────┬──────────────┬─────────────┘
    │ OIDC         │ /be/*        │ 其余路径
    ▼              ▼              ▼
 Rauthy       用户的 agent        用户的 webui
 (独立认证    runtime 进程        server 进程
  服务)       (隔离数据目录)      (隔离数据目录)
```

## 数据隔离模型

每个用户拥有独立的进程对（Python agent runtime + Next.js webui server），
进程以私有环境变量启动：

| 环境变量 | 指向 | 隔离内容 |
|---|---|---|
| `HOME` | `<state>/users/<uid>/home` | 一切 home 相对路径的兜底隔离 |
| `JW_DATA_DIR` | `<state>/users/<uid>/data` | 会话 sessions.db、记忆、知识库 knowledge.db、更新中心状态 |
| `XDG_CONFIG_HOME` | `<state>/users/<uid>/config` | 模型配置 config.yaml、MCP 配置、codex runtime 状态 |
| `JW_WORKSPACE_DIR` | `<state>/users/<uid>/workspace` | 工作区文件、文献、产出物 |

用户管理（注册、密码、MFA、禁用）完全由独立的 Rauthy 服务负责，
金乌网关只通过标准 OIDC 协议与其对接。

## 开发者模式（免登录、免 Docker）

调试界面或 agent 时不需要每次都登录、也不必跑 Rauthy：

```bash
deploy/multiuser/dev-gateway.sh
# 打开 http://127.0.0.1:8090 —— 直接以"开发测试用户"身份进入
```

该模式下：
- 认证完全关闭，任何来访者都被视为同一个内置测试账户
  （默认 `开发测试用户 <dev@localhost>`，可用 `JW_GW_DEV_USER_NAME` /
  `JW_GW_DEV_USER_EMAIL` 改）；
- 用户面板显示"开发"徽标，退出按钮自动隐藏（没有可登出的对象）；
- 进程隔离架构与生产完全一致——测试账户同样有自己独立的
  runtime/webui 进程与数据目录（默认 `~/.jw-gateway-dev`），
  因此它是真实部署的忠实替身，不是另一套简化代码路径；
- 启动日志会打印显眼警告。**永远不要**把开发者模式暴露到网络上。

迁移提示：开发者模式的数据在 `~/.jw-gateway-dev`，与正式部署的
`<state>/users/` 互不干扰；想"带着数据转正"，把对应 uid 目录拷过去即可。

## 部署步骤

### 1. 启动 Rauthy

```bash
cd deploy/multiuser
docker compose up -d
# 从日志读取 admin@localhost 的初始密码:
docker logs jw-rauthy 2>&1 | grep -i password
```

打开 `https://localhost:8443`（自签名证书，浏览器需手动信任），
用 `admin@localhost` + 初始密码登录管理后台。

### 2. 创建 OIDC 客户端

Rauthy 管理后台 → **客户端** → **+新增**：

- Client ID: `jw-gateway`，勾选"机密"（confidential）
- Redirect URI: `<网关公网地址>/auth/callback`，例如
  `http://192.168.1.10:8080/auth/callback`
- Post Logout Redirect URI: `<网关公网地址>/`
- flow 保持默认 `authorization_code`（Rauthy 强制 PKCE S256）
- scopes 保持默认 `openid email profile`
- 保存后在客户端编辑器中生成/查看 **client secret** 并复制

**自签名证书的 CA 提取**（仅 LOCAL_TEST/自签名部署需要）：

```bash
# 抓取完整证书链，取最后一个（自签名根 CA）写入 pem：
echo | openssl s_client -connect localhost:8443 -showcerts 2>/dev/null \
  | python3 -c "
import sys, re
raw = sys.stdin.read()
certs = re.findall(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', raw, re.S)
open('rauthy-dev-ca.pem', 'w').write(certs[-1] + '\n')
print('CA written,', len(certs), 'certs in chain')
"
```

把 pem 路径填入 `JW_GW_OIDC_CA_BUNDLE`。生产环境使用正式证书时该变量留空。

**注意**：不要对 Rauthy 探测不存在的路径（如手工扫描 /docs、openapi.json
等）——Rauthy 会把来源 IP 加入黑名单导致后续全部 429。若已触发，
测试环境可重建容器卷，或等待黑名单过期。

### 3. 创建用户

Rauthy 管理后台 → **Users** → 新建用户，填写邮箱；用户会收到设置密码
的邀请邮件（测试期间在 mailcrab `http://localhost:1080` 查看）。

### 4. 配置并启动网关

```bash
cp gateway.env.example gateway.env
# 编辑 gateway.env: OIDC secret、公网地址、路径等
```

运行（前台调试）：

```bash
set -a; . ./gateway.env; set +a
python -m jw.multiuser
```

systemd 单元示例 `/etc/systemd/system/jw-gateway.service`：

```ini
[Unit]
Description=JW multi-user gateway
After=network-online.target

[Service]
Type=simple
User=jw
EnvironmentFile=/opt/jw/gateway.env
WorkingDirectory=/opt/jw
ExecStart=/opt/jw/.venv/bin/python -m jw.multiuser
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

### 5. 验证

浏览器打开网关地址 → 自动跳转 Rauthy 登录页 → 登录后回到金乌界面。
左下角应显示当前用户与退出按钮。再开一个浏览器用另一用户登录，
两边会话、工作区、记忆互不可见。

## 运维说明

- **资源**：每个在线用户约 200MB（runtime）+ 100MB（webui）内存；
  空闲 `JW_GW_IDLE_TIMEOUT` 秒后进程自动回收，下次访问冷启动。
- **备份**：`<state>/users/` 包含全部用户数据；rauthy 卷包含账户。
- **网关重启**：会终止所有用户进程（状态均在磁盘，用户刷新即可恢复）。
- **TLS**：生产环境建议在网关前放 nginx/caddy 终止 TLS，
  并正确设置 `JW_GW_PUBLIC_ORIGIN`；Rauthy 亦应配置正式证书。
- **邮件**：邀请/重置密码需要 SMTP；把 compose 里的 mailcrab 换成真实中继。

## 已验证行为（docker 自签名 Rauthy + 本机网关）

- 完整 OIDC 授权码 + PKCE 流程：未登录访问 → 跳转 Rauthy → 登录 →
  回调 → 会话 Cookie → 进入界面，左下角显示用户名。
- 双用户（alice/bob）并发登录：各自独立的 runtime/webui/app-server
  进程、独立端口、独立数据目录树。
- 登出：清除本地会话并经 Rauthy end_session 终结 SSO 会话，
  再次访问需要重新登录（不会出现"登出后秒速自动重登"）。
- 新用户邀请邮件流程：管理员建用户 → mailcrab 收到中文重置邮件 →
  用户自选密码/通行密钥账户类型并设置密码。

## 当前限制

- 会话过期后，进行中的流式响应会中断；浏览器会在下次请求时跳回登录页。
- 每用户的 webui 进程带来约 100MB 开销（后续可优化为共享进程）。
- OAuth 模式的 ccproxy 端口冲突尚未按用户分配（影响仅使用 OAuth
  模式的用户，可在用户 config.yaml 中单独配置 `ccproxy_port`）。
- 空闲回收（`JW_GW_IDLE_TIMEOUT`）已实现但未做长时间等待验证。
- 网关在 OIDC 模式下尚未验证管理界面中的用户自助注册开关——
  当前用户由管理员在 Rauthy 后台创建（邀请邮件流程已验证）。
