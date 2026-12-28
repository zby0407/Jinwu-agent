# 项目目录与数据位置

本仓库把版本化资源与运行期状态分开：

```text
.
├── jw/                 主程序、工具与子 Agent 配置
├── src/                科研合同和确定性工作流源码
├── research/           规范、Schema、示例、测试和策划知识资料
├── projects/           可选的版本化权威输入快照与本地项目状态
├── tests/              主应用测试
├── webui/              前端
└── workspace/          所有可变的本地项目状态
```

`research/` 中的内容属于代码库，不应被任务运行直接改写。运行过程中产生的
文件统一进入 `workspace/`：

```text
workspace/
├── data/                       本地科研数据的唯一主副本
├── features/                   由主数据计算出的衍生特征
├── literature/                 已下载并核验来源的文献缓存
├── artifacts/                  跨任务保留的分析图表与脚本
├── papers/                     跨任务保留的研究说明与报告
├── projects/
│   └── <project_id>/
│       ├── shared/data/        注册后的项目权威数据（按需创建）
│       ├── shared/data_manifest.json
│       └── runs/               项目共享运行目录及保留的独立运行目录
├── knowledge_base/             知识库 Markdown 镜像
├── runtime/contracts/          独立合同工具的临时运行状态
└── archive/                    迁移前的历史合同产物
```

普通 WebUI 新会话绑定项目共享运行目录。已有独立绑定和新建派发任务的目录不搬移；右栏「工作区」在项目内汇总可核验的研究会话文件，不视机器人、定时任务或项目根目录为文件来源。文件浏览范围不改变执行和写入范围。

运行目录采用三段治理模型（capture → process → deliver）：

```text
runs/<run_id>/
├── inputs/         用户上传或项目注入的源材料，原则上只读
├── work/           分析代码、笔记、中间文件和实验过程
├── deliverables/   唯一面向用户的交付区；侧边栏“产物”优先展示这里
├── scientific_data/objects/sha256/  按需创建，保存按内容寻址的只读原件
├── .worktrees/     活跃实验的临时工作目录
├── task.json       系统绑定的任务范围记录（界面中默认隐藏）
└── .git/           该运行目录的原生 git 历史，turn 完成后自动 checkpoint
```

治理约定：不把 `archive/`、`backup/`、时间戳副本或 `*_v1` 目录当作版本机制；
需要回看时直接使用该任务工作区里的 git 历史；agent 只应进行非破坏性检查/提交，不应 reset --hard、clean 或 rebase。确定性工具仍可能按需创建
`outputs/`、`receipts/` 等兼容目录，但它们不再是每个空任务的默认骨架；最终
面向用户的文件应复制或写入 `deliverables/`。项目共享数据继续通过 manifest 和
hash 校验绑定到当前任务，不通过搜索历史 run 隐式继承上下文。

数据维护规则：

1. 复现套件冻结的权威输入位于 `projects/default/shared/data/`，并由
   `projects/default/shared/project_data_catalog.json` 记录来源、字节数和 SHA-256。
2. `projects/default/runs/`、共享决策、知识导出和其他运行期状态只保留在本地，不进入本仓库的主 Git；单个 run 内部的 `.git/` 是该任务的本地 checkpoint 历史。
3. 使用其他工作区时，不直接编辑 `<workspace>/projects/*/shared/data/`；应通过数据获取脚本
   生成或刷新项目数据清单。
4. 示例、fixture、估算值和模拟观测不得注册为 `primary_data`。
5. 知识库的权威 SQLite 数据库默认位于 `~/.jw/knowledge.db`，对应的可读
   Markdown 镜像位于 `workspace/knowledge_base/`。
6. `JW_WORKSPACE_DIR` 指定运行根目录。根目录中的 `.jw-workspace-bindings/`
   保存相对任务路径，随工作区一起迁移。已有独立任务可用 `task.json` 的会话、
   项目和运行标识重新绑定。`JW_DATA_DIR` 可以迁移 `~/.jw/` 中的全局 SQLite 状态。

当前冻结输入包括 WDC-SILSO Version 2.0、MWO/WSO 极区场、WSO 当前极区场和 NOAA
F10.7 月度数据。来源与许可证见
[`projects/default/shared/DATA_LICENSES.md`](../projects/default/shared/DATA_LICENSES.md)。

## 实验快照和只读原件

自动检查点在暂存前检查新增、修改及已暂存的路径。单文件超过 32 MiB 时跳过该版本，返回 `oversized_skipped`。文件仍在磁盘上。已经手工暂存的大文件会退出暂存区，历史 Git 对象不会被自动清理。实验合入和归档会拒绝仍有未提交成果的工作区。遇到超限结果时，先把需要长期保存的内容移至持久存储，在实验中留下可复核的引用和校验值。

同一任务工作区内，`sci_data_acquire_only`、`sci_data_run` 和网页发现按完整 SHA-256 复用原件，来源和获取时间仍分别记录。回执中的 `object_ref` 相对于任务目录，读取时校验路径与摘要。相同内容不会授予其他任务网络权限，也不能作为独立证据重复计数。旧回执仍按原路径读取。独立导出的自包含复算包保留原始文件。

通过实验面板的“保存快照”、MCP 的 `exp_branch_snapshot` 或工作区实验接口的 `snapshot` 操作，可以单独提交一个活跃分支。Python 调用使用 `jw.workspace_git.GitExperimentWorkspace`。

```python
from jw.workspace_git import GitExperimentWorkspace

experiments = GitExperimentWorkspace(run_directory)
experiments.create()
experiments.snapshot("固定实验基线")
trial = experiments.fork("control")
# 在 trial["worktree"] 中执行实验并保存结果。
experiments.snapshot("保存对照结果", branch=trial["branch"])
comparison = experiments.compare(["control"])
```

确认结果后用 `promote("control")` 合入，或用 `destroy("control", reason="保留对照")` 打标签归档并移除临时工作目录。分支从任务当前 Git 提交派生，另以 `input_objects` 记录上传文件的哈希，涵盖未进入 Git 的大输入。实验的 `inputs/` 仍是原路径的只读文件。支持写时复制的文件系统优先使用私有克隆，其他环境使用独立副本。项目级登记数据按同样方式复用已核验的相同版本，分别保留路径和来源。

**备份整个任务时请同时保留 `scientific_data/objects/` 和 Git 历史。** 原件不进入 Git。分支内新采集的原件在保存快照、合入或归档时校验并保留至任务目录。归档后，可从标签恢复回执并通过 `sci_data_inspect` 核验。删除仍被引用的原件会阻断复核。当前不会自动清理历史原件。

## 科研工具代码

通用科研能力按用途组织，不把某一次任务的阶段接续、预算账本或设计版本带入主程序：

| 位置 | 用途 |
| --- | --- |
| `jw/research/authoring/` | 规划、分析声明、候选排序和独审裁决的模型输入 Schema 与结构反馈；科研值仍由 Agent 提供 |
| `jw/report_contract.py` | 科研报告必填章节、模板和释放前完整性检查 |
| `jw/literature_full_text.py` | 有界公开论文获取、正文提取、任务绑定与来源校验 |
| `jw/solar_acquisition.py`、`jw/tools/solar_acquisition.py` | 白名单太阳观测的有界获取；下载须有宿主注入的明确授权 |
| `src/automatic_experiment/` | 通用输入快照、代码检查、隔离执行、事实验证和报告生成 |
| `scripts/check_experiment_runtime.py` | 检查隔离执行环境；详见[运行环境说明](guides/automatic-experiment-runtime.md) |

旧 B3 的 `fresh_*`、`step6_direct`、版本接续和专项计费中间件已从运行时代码中移除。
新任务使用普通 CLI/TUI/WebUI 入口和原生科研角色；任务提示、观测、生成的科学代码、
审查与结果保存在独立任务目录。切换模型使用现有模型配置和兼容层，
不需要恢复旧任务的 driver。结构校验通过不能代替数据资格、科学独审或真实执行。

交接项目时可使用[下一智能体的只读了解提示词](guides/read-only-project-introduction.md)。
后续工作重心由用户另行指定，文档中的历史命令和待办不构成执行授权。
