# 本机订阅会话

在 **新对话 → 本机订阅 ↗** 或 **模型与 API → 本机订阅会话** 打开独立窗口。金乌在本机启动你安装的官方客户端，客户端负责账号、计费、模型推理和工具。现有 ChatGPT 会话及 API 模型继续使用原入口。

![选择 OpenCode Go 和确认计费设置](assets/local-subscriptions.png)

## 第一次连接

1. 在同一台 Linux 或 macOS 电脑上启动金乌后端和 WebUI，用浏览器访问 localhost 或回环地址。当前需要单个后端进程和本机直连。Windows 原生、远程网关、容器外的客户端、Bot 和定时任务不支持此入口。
2. 选择来源。找不到命令时，核对安装包来源，按页面提示安装到后端 PATH，必要时重启金乌。安装和登录都由你操作。
3. 复制页面显示的完整登录命令到本机终端。该命令进入独立的 `~/.jw-subscriptions/<来源>`，清除继承的 API、代理等环境变量，仅传递运行所需的基本环境。旧终端中已登录的账号可能需要再次授权。无图形环境时按官方提示手动打开验证地址。请勿把授权码或密钥粘贴到聊天框。Claude Code 也可以直接在页面的原版终端内操作。
4. 完成登录，退出外部客户端，点击「重新检测」。客户端存在、授权已配置、可列出模型都不能证明本轮有额度。检查官方账户、工作区和超额付费设置，确认后连接。连接本身不会由金乌提交推理消息。
5. 核对窗口显示的模型，再输入文字并发送。一个窗口可连续多轮。需要换来源时结束会话并重新选择。关闭、刷新或停止会结束当前会话，无法在金乌恢复。官方客户端可能另存历史，退出账号和清理记录请用同一专用目录下的官方操作。

## 各来源的登录和费用

| 来源 | 在专用目录中的操作 | 连接时的检查和限制 |
| --- | --- | --- |
| [Kimi Code](https://www.kimi.com/code/docs/kimi-code-cli/guides/ides.html) | 用 Node 版 `kimi login` 进行会员 OAuth 登录 | `kimi provider list` 需只显示托管的 Kimi Code OAuth 提供商，再用 `kimi acp`。会员额度与其他客户端共享。 |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) | `copilot login`，确认账号席位、组织策略和额外 AI Credits 预算 | `copilot --acp --stdio` 在连接时检查认证。隔离 BYOK 环境，存在自定义 providers.json 时拒绝连接。 |
| [Claude Code](https://code.claude.com/docs/en/legal-and-compliance) | 在原版 `claude` 中直接登录，使用 `/status` 核对 Claude 账号、套餐和额外用量 | 通过本机伪终端显示原版界面，保留全部内置认证和审批。金乌仅查询 `claude auth status` 的状态，不代登录。选择 API 或云提供商仍可能产生独立费用。产品发行前须确认适用的 Anthropic 商业条款。 |
| [Qwen Code](https://github.com/QwenLM/qwen-code/blob/main/docs/users/configuration/auth.md) | 在 `qwen` 的 `/auth` 选 Qwen Account with Subscription，使用 chat.qwen.ai Plus 或 Pro | 旧免费 OAuth 已停。使用支持 `--acp --auth-type qwen-subscription` 的版本，检查模型标识。空账号也可能建会话，须在客户端核验登录。国内 App 会员、百炼按量和 Token Plan 均不在此入口。 |
| [Grok Build](https://docs.grok.com/build/cli/reference) | `grok login`，在客户端选择第一方 Grok 模型 | 查询 `grok whoami`，使用 `grok agent stdio`。无法识别第一方模型时停止。注意套餐上限、额外积分和第三方模型费用。 |
| [OpenCode Go](https://opencode.ai/docs/go/) | 在 `opencode` 输入 `/connect`，选 OpenCode 并登录已开通 Go 的工作区。若官方客户端要求 Key，请在客户端配置该工作区的 Go 订阅 Key。用 `/models` 选 Go。 | 仅启用 `opencode-go`。从 ACP 目录选择当前 Go 模型或首个 Go 模型，要求客户端返回相同的 `opencode-go/<id>`，否则停止。普通默认模型和 Zen 按量通道均不会作为备选。 |

**Go 超额扣款**　请在 Console 的 Go subscription 中关闭 **Use balance**。Go Teams 默认开启此选项，超额可能扣工作区余额。金乌无法查询这个开关、实际归属或剩余额度。未确认时请勿发送。其他来源也应检查额外用量或自动充值设置。

## 工具、停止和隐私

- 除 Claude 外，使用 [ACP](https://agentclientprotocol.com/) 传输文本和工具状态。收到工具审批请求时查看参数，选择拒绝或仅允许一次。无法明确对应一次授权时默认取消。金乌不提供编辑器文件、终端或额外 MCP 服务。Claude 的工具操作直接在原版终端中审批，按 Esc 中断。
- 客户端有本机用户权限。临时工作目录和独立 HOME 不能代替系统沙箱。官方客户端可能自行读取文件、使用系统钥匙串、执行默认允许的操作、访问网络或留存历史。专用目录请勿配置自动审批、插件、其他提供商或回退模型。只在信任本机软件和同一用户下的进程时使用。
- 金乌不会注入当前研究项目、派发任务或自动将失败请求转入 API。报错时先检查登录、网络和版本。点击「停止并结束会话」会发送 ACP 取消通知并终止本地进程组，无法撤回已提交的请求、费用或工具副作用。页面断开后约 45 秒无轮询将回收进程，临时目录中的成果应在关闭前自行保存。

## 验收

离线测试用替身覆盖五个 ACP 进程的多轮分片、审批与拒绝、停止、错误和本机校验，并测试 Claude 终端输入输出。可运行 `uv run pytest tests/test_local_agents.py tests/test_chatgpt_subscription.py`，在 webui 运行 `npx playwright test subscriptions.spec.js`。

真人验收需分别使用有权益的本人账号，检查登录前后状态、选中的模型和官方用量，发送一条短消息并追问，再分别拒绝和单次允许无害工具请求、中断长回复。检查退出账号或无额度时不会改走其他提供商。Go 需核对工作区余额没有变化。真实请求可能消耗额度。
