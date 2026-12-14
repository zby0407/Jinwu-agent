# 沙盒、工作区与安全

WebUI 同一项目的会话可共用运行目录，平行实验按需创建独立 worktree。项目运行目录下的 `inputs/` 与项目的 `shared/data/` 在 Codex 联网、离线两套权限中均只读；计算结果写入 `work/` 或 `deliverables/`。命令预检用于提前提示，不代替文件系统权限。台账和血缘记录保存在项目的 `shared/` 下。

Critic 和可执行 Wiki 只允许在一次性目录中写入，禁用网络。macOS 需要 `sandbox-exec`，Linux 需要可用的 `bwrap` 和用户命名空间，Windows 需要默认 WSL2 发行版中的 `/usr/bin/bwrap` 和 `/usr/bin/python3`，且只接受 Python 复算命令。缺少隔离能力时不回退到宿主机直接执行。临时目录只隔离写入，不保证其他文件不可读。自动实验另有[运行环境要求](automatic-experiment-runtime.md)。

这些边界缩小误操作、恶意代码和任务串扰的影响范围，不构成绝对保证；平台隔离能力不同，危险模式也会放宽文件访问，仍需审查数据来源与结果。
