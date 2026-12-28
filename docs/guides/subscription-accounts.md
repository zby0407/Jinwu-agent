# 在金乌使用个人订阅

从本机浏览器打开「设置 → 模型与 API」，选择账号并点登录。授权页如果要求输入设备码，使用金乌对应账号行中显示的验证码。授权完成后，该行会列出官方客户端返回的模型。打开新会话，在输入框旁的模型菜单中选择账号和模型。

![模型与 API 中的订阅登录入口和 Kimi 账号地区选择](../../.github/assets/subscription-accounts/settings.png)

使用订阅无需在金乌输入 API Key。订阅不会替换系统默认模型。切换服务商或断开后重新登录时，请新建会话。断开会清除金乌为此账号创建的本地客户端目录，历史消息仍可在金乌查看。若要撤销厂商授权，还需在厂商的账号管理页面移除授权。

| 账号 | 需要的本机客户端 | 登录提示 |
| --- | --- | --- |
| ChatGPT | Codex | 由 Codex app-server 管理登录和订阅。 |
| Grok | [Grok Build](https://x.ai/build) | 使用有 Grok Build 权限的账号。 |
| Kimi Code | [Kimi Code CLI](https://www.kimi.com/code/docs/) | 登录前选择国内站或国际站。 |
| OpenCode Go | [OpenCode](https://opencode.ai/download) | 授权时选择订阅了 Go 的工作区。只显示 `opencode-go/` 模型。 |
| GitHub Copilot | [GitHub Copilot CLI](https://github.com/github/copilot-cli) | 使用有 Copilot 权限的 GitHub 账号，按 GitHub 提示确认设备码。 |

## 会话和额度

Grok、Kimi Code、OpenCode Go 和 Copilot 使用官方客户端的 ACP 接口。客户端接收当前项目路径和输入，使用自己的模型、工具和权限机制。金乌支持流式回复、工具授权、停止和续聊。Codex 特有的分支、回退、上下文压缩和研究工作流不适用于这些会话。订阅账号仅供本机交互式对话使用。

金乌不会在授权或额度失效时切换到 API 账号。厂商自行管理订阅内额度及额外用量，例如 OpenCode Go 的 Use balance 和 Kimi 的加油包。请在厂商控制台确认是否允许额外扣费。

## 排查连接问题

- 找不到客户端时，安装对应官方 CLI 后点「刷新」。金乌在自己的运行目录、常见安装目录和系统 PATH 中查找可执行文件。已验证协议握手的版本为 Grok 1.0.116、Kimi Code 2.5.3、OpenCode 2.5.1、Copilot 1.0.129。
- 授权页未自动打开时，点「重新打开授权页」。授权码只用于自己发起的流程，不要分享。超过 10 分钟请重新登录。
- 登录后没有模型时，检查套餐、工作区、客户端版本和网络。模型列表保存于本机，点击「刷新」可重新读取。授权失效后请断开并重新登录。
- 使用 localhost 或 127.0.0.1 访问金乌。订阅接口通过同源代理验证本机来源。客户端在金乌运行目录的 `subscriptions` 子目录中使用独立配置，不读取终端里配置的厂商 API Key。
