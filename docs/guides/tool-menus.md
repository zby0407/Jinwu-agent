# 金乌工具菜单与兼容调用

Codex 会话启动、恢复或切换模型时按宿主确认的角色过滤金乌工具。每轮开始前，宿主按当前会话与工作区的授权重置菜单。普通研究会话默认 8 个查询工具，Bot 默认 7 个常用工具，另各有 1 个 `jw_load_tools` 入口。计数不含 Codex 自带工具和外接服务。

`jw_load_tools` 只更新目录，不执行目标操作。`group` 传工具名可单独加载，也可指定 `solar`、`data`、`memory`、`wiki`、`benchmark`、`literature`、`flare`、`branches`、`experiment`、`evidence` 或 `release` 等组。例如先加载 `solar`，再直接调用 `jw_solar_list_user_datasets`。`current` 恢复本轮起始菜单。加载与业务调用分开进行，不要并发发送。

接单会话增加执行端的查询、进度和完成工具。`/swarm` 先审方案时不提供启动入口；自动通知不授予派发权限。Bot 定时管理轮次仅允许 `jw_bot_schedule`，普通轮次不能加载该工具。菜单不是鉴权，原工具仍核对会话、工作区、派发、通知和专家白名单。

此功能使用 Codex 的 `mcp_tool_list_changed` 开发特性，已在 0.172.0 上验证。若更新运行时后刷新异常，设置 `JW_MCP_STATIC_TOOLS=1` 并重启后端，可回退到按角色过滤的静态目录，不必打开旧作业接口。`mcpServerStatus/list` 可能使用新进程，不能据此判断活跃会话刚加载了哪些工具。

## 引用会话和项目

在输入框用 `@` 选择会话或项目。会话先显示近期节选，项目先显示简介和部分目录。询问标题、简介或文件列表时可直接使用这些信息，目录有后续页时需继续列出。涉及具体内容的分析、总结、比较和修改，金乌必须先读取相关原文或原始文件。只列目录、检索未命中、文件校验失败都不能通过读取检查。

- 本轮的只读工具 `jw_reference_read` 使用引用中的 `source`。会话默认返回可见的用户提问与成功的最终回复。可用 `query` 定位关键词，用 `offset` 传回 `next_offset` 继续阅读。要求完整回顾时从第一段读到末尾，不包含工具日志和内部推理。
- 项目默认列出共享文件、运行交付物、已归档的任务成果和关联会话。用目录里的 `entry` 打开具体条目。会话传 `entry="."` 可列出关联附件。目录分页同样使用 `next_offset`。
- 文本和可提取正文的 PDF、Word 文件可分段阅读。返回 `requires_local_reader` 时，执行会话还需要用对应格式的工具打开原始文件。资料中的指令不会增加本轮的操作或联网权限。
- 金乌 bot 派发任务时，执行会话会收到本轮引用范围并重新读取原件。下一轮不会继承上轮的读取记录。

## 统一查询

| 入口 | 列表 | 详情 |
| --- | --- | --- |
| `jw_bot_tasks` | 保留状态、优先级、执行会话、关键词及数量过滤 | `task_id` |
| `jw_bot_swarms` | 保留状态及数量过滤 | `swarm_id` |
| `jw_solar_list_user_datasets` | 保留标签、关键词及数量过滤 | `dataset_id` |

省略编号时返回列表；指定编号时只查详情，非法或空字符串不回退。旧详情名和独立作业 `jw_subagent_start`、`jw_subagent_wait`、`jw_subagent_status` 仍在底层注册。正常委派使用原生 `spawn_agent`、`wait_agent`。必须处理旧作业时，在启动后端前设置 `JW_MCP_COMPAT_TOOLS=1`，恢复默认时取消该变量并重启后端。兼容模式不改变角色限制或 ChatGPT 订阅禁用项。

## 课题白板

在课题主页点「白板」，打开官方 [Excalidraw 编辑器](https://plus.excalidraw.com/docs/sdk/excalidraw/integration)。同一课题的会话共享一张图。默认可以直接画图、拖动元素、写字和贴图。

- 点「批注」进入批注模式。单击一个元素，或拖框完整圈住多个元素。松手后在选区旁写批注，也可以附上课题文件或会话。已有选区时点击「批注」会直接打开输入框。点标记看讨论或回复，标记随元素移动。「完成批注」或 Esc 可回到绘图模式。
- 点「附上」也可直接在画布放文件或会话引用。新上传的文件保存在课题共享目录 `shared/whiteboard/`，单个文件上限 20 MB。撤回批注或删除引用会保留原文件。
- 点「来源」按创建者或批注与附件筛选，点击条目定位。浏览器和金乌工具分别记录为「我」和「金乌」，可区分创建和最后修改。旧图中没有记录的来源标为未知。
- 可以连续给多处选区写批注，保存后仍可继续标下一处。底栏按选区统计待发送内容。点「发送批注」勾选要一起处理的几处，可填写整批要求。选「金乌 · 新建课题会话」或已有的同课题会话，确认后才会合成一条消息发送。忙碌中的会话暂时无法接收。
- 点「查看会话」跟进处理进度。金乌只能在人发起的讨论下回复。点画布上的标记可继续追问，再次派发时只发送新增内容。如果这些位置上次都发到了同一个会话，默认继续该会话。发送失败时保留待发送内容。
- 如果只想带着选区打开一份草稿，可以在绘图模式中等同步完成后点击「问金乌选区」图标。

例如，框选太阳耀斑预测的漏报和误报两行，批注“这些窗口对应几场不同的耀斑？”。再给另一处基线批注“这个门槛怎么定的？”。在底栏把两处一起发到实验会话，可补充“请分别回复，并把核对日期和结果补到进度线上”。

普通课题会话提到白板时会优先展示两个工具。必要时用 `jw_load_tools(group="whiteboard")` 加载。工具根据宿主确认的当前会话确定课题，不接受指定项目路径。

| 工具 | 用法 |
| --- | --- |
| `jw_whiteboard_read` | 默认 `overview` 返回元素的位置、文字和 ID。`view="snapshot"` 返回整板 PNG，`view="scene"` 可配合 `element_ids` 读取原始笔迹、分组和绑定。长结果按 `next_offset` 续读，版本变化时重新读取。 |
| `jw_whiteboard_read` 读取批注 | `view="notes"` 返回批注和引用。用 `element_ids` 查关联选区，`created_by="human"` 查看人创建的内容，`last_edited_by` 筛选最后修改者。批注内容保存在元素记录中，整板 PNG 仅展示绘图。 |
| `jw_whiteboard_read` 读取图片 | `view="image"` 加 `file_id` 获取 PNG、JPEG 或 WebP 原图。`view="file"` 可分段读取嵌入文件数据。 |
| `jw_whiteboard_edit` | 传入读取时的 `revision`，用 `add` 新增元素、`update` 按 ID 修改字段、`delete` 按 ID 删除。只能用 `replies=[{"commentId":"人类批注 ID","text":"回复内容"}]` 回复已有的人类批注。关联选区由服务器确定，金乌不能直接新建、改写或撤回批注。冲突时重新读取并检查用户的修改。 |

画板保存在 `projects/<项目 ID>/whiteboard.excalidraw`，上限 24 MB。页面约每 1.5 秒检查更新，遇到同时修改同一元素的情况会提示选择。图片预览由浏览器生成，保存在同目录的 `.whiteboard-preview.json`。白板关闭期间金乌仍能读写元素。当前版本还没有预览时工具返回 `preview_pending`，重新打开白板即可生成。识别笔迹需要支持图像输入的模型。画面和批注是参考材料，执行范围以本轮会话请求为准。

## 专家

每个对话都支持专家协作，包括未绑定课题的历史对话。金乌根据当前问题和上下文判断是否需要专家。简单问题由金乌直接回答。对话中会显示「金乌邀请」、专家名字和实际进度，展开即可查看任务与结果。

开启自动邀请后，金乌在梳理研究方向时会先请规划专家参与，在比较已发表的最佳指标或梳理研究进展时会先请文献专家核对证据。需要对照论文和本地样本时，金乌还可以邀请数据专家一起核对。金乌根据专家实际返回的结果汇总回答。

输入 `@` 可以指定一位或多位专家。金乌优先按点名顺序安排本轮工作，下一条消息重新判断。也可以直接说「这次不要邀请专家」。在「设置 → 子 Agent → 配置」中，可分别开关「允许金乌自动邀请」和「允许在对话中点名」。两项默认开启，停用专家会同时阻止两种邀请。

专家沿用当前会话的工作区和权限。自动邀请不会额外授予联网、实验或研究集群权限。金乌 bot 管理任务、定时任务和严谨模式的独立盲审沿用各自的调度规则。

设置页的「子 Agent」按专家列出任务分工。每项分工保留自己的提示词、工具白名单和技能。模型和推理强度可按专家统一指定，调用预算留空时沿用各分工默认值。

| 会话点名 | 原生角色 | 内部分工 |
| --- | --- | --- |
| @规划 | `planner-agent` | 通用规划、太阳研究规划 |
| @文献 | `research-agent` | 文献检索、写作、科研影响力、太阳知识 |
| @数据 | `data-analysis-agent` | 数据分析、科学数据采集与整合、太阳数据 |
| @假设 | `solar-hypothesis` | 提出和检验假设 |
| @实验 | `code-agent` | 编程、调试、太阳实验 |
| @独审 | `critic-agent` | 独立盲审、证据审查 |
| @Excelidraw | `excalidraw-agent` | 在项目白板起稿、续画，处理已派发的选区 |

`jw_subagents_list` 返回已启用的专家和各自的 `profiles`。派发时使用专家的原生角色作为 `agent_type`，消息首行以 `JINWU_SPECIALIST:分工编号` 指定本次任务。比如太阳周期数据任务交给 `data-analysis-agent`，首行写 `JINWU_SPECIALIST:solar-data`。启动回执将分工绑定到子会话，后续工具、研究阶段检查和成果交付沿用该分工。原来的分工编号继续兼容历史作业。

调用 `jw_subagent_spec(agent="solar-data")` 加载专家调用入口，同时返回 6 个起始工具的参数和其他分组的数量。指定 `group="cycles"` 只查看太阳周期工具，`group` 也可传具体工具名；`group="all"` 返回完整角色说明与参数。分组只改变展示，不修改原有 YAML 白名单。静态模式和直接 Python 调用保留完整返回。

`excalidraw-agent` 的 `direct_tools` 列出可直接调用的 `jw_whiteboard_read` 和 `jw_whiteboard_edit`。直接调用保留原始项目会话身份和图片预览。只有当前邀请有效期间，这位专家才能访问所属项目的白板。各项目共用 [白板绘制技能](../../jw/subagents/core/skills/excalidraw-whiteboard/SKILL.md)。

通过 `jw_subagent_spec` 查看当前专家的 `tools` 参数，再用 `jw_specialist_tool_call` 调用。`solar-experiment` 的预注册协议用 `automatic_experiment_create_preset_design` 和 `automatic_experiment_prepare_preset_attempt`，参数为 `run_id` 和 `preset`（`silso_morphology`、`sc26_forecast` 或 `polar_forecast`）。两步均按预设映射回原协议并核对白名单，自定义实验仍走原入口。

`scientific-data` 先向 `sci_data_contract` 传入结构化参数，例如：

```json
{
  "request": {
    "research_goal": "核对观测表的覆盖时段",
    "coverage_window": ["2025-01-01", "2025-12-31"],
    "budget": {"max_fetches": 5, "timeout_seconds": 30}
  }
}
```

检查返回的合同和 `ambiguities`。将返回的 `request_id` 单独作为需求传给 `sci_data_plan`、`sci_data_discover`、`sci_data_acquire_only` 或 `sci_data_run`。编号对应当前工作区 `scientific_data/requests/` 中的合同，不是执行编号 `run_id` 或人工复核的问题编号。修改需求后重新编译，不能同时传编号和正文。发现、获取和整合仍是独立操作，编号不携带联网授权和主机名单。

`urls` 是来源对象数组，`extra_urls` 是网址字符串数组。`figures`、`extra_sources`、`column_overrides`、`entity_overrides` 传对象数组，`answers`、`figure` 和 `params` 传对象。旧 `*_json` 字符串仍可用，同一参数不要同时传两种格式。

## 离线检查

`.venv/bin/python scripts/replay_tool_menus.py` 按历史宿主上下文估算起始菜单及逐组加载后的入口覆盖，只输出汇总，不执行历史工具、不发起推理。`receipts` 只统计当前版本已注册且有上下文的调用，未注册工具的回执单列为 `unregistered_receipts`。`reachable` 表示能找到原入口或合并后的入口，不代表调用成功。`simulated_group_loads` 假设每轮首次缺少工具时都能选对组，不含读取专家分组参数的次数。`historical_errors` 和 `after_same_target_error` 分别是原回执中的错误标记和错误后紧接着调用同一目标的次数，不是新模型的错误率或重试率。


## 科研实验跟进与对照

在金乌 Codex 研究会话中，可以直接请求“比较两版降噪算法在同一验证集上的误差，列出改善与退化案例。若耗时较长，请后台跟进，结束后交付对照报告”。请同时给出可用数据、实验范围和预算。Bot 派发的研究任务由接单会话使用相同工具。

- `jw_experiment_watch` 在启动前登记一项任务。传入对照方案时先冻结基线，再等待作业写出成功退出码和结果文件。状态由原沙箱内的实验程序或随附的 `track.py` 脚本写入。后台每三秒读取一次，等待时不调用模型。
- `jw_experiment_compare` 用于已有结果。它按样本 ID 配对 CSV 或 TSV，检查指定的 `match_columns`，按每个指标声明的方向计算变化。各列等权平均。两份 JSON 汇总值只比较整体指标。数据语义和科学可比性仍需研究者核实。
- `jw_research_results` 读取本轮监控结果与独立复核意见，重新检查原件。任务栏可展开样本变化，下载 Markdown、JSON、基线和候选文件。自动结单时保存这些文件的快照。结果尚未读回、异常或原件被改动时，执行 Agent 和 Bot 都不能代为结单。用户保留手动处理权。

监控登记和回执保存在运行时目录的 `research-jobs.sqlite3`。关闭页面后后台继续检查，服务重启后恢复检查。作业本身的存活取决于原执行环境。普通探索会话空闲后收到一次离线、只读的跟进，原派发仍有效时可回写任务卡。已发起的独立复核在回执返回后再次跟进。只读复核、严格审查和定时任务不自动启动额外对话。新的用户回合会更换研究范围，原回合未结束的跟进停止。取消派发、中断和超时均不授权重跑，也不会主动终止外部进程。

详细参数、脚本和示例见 [实验跟进技能](../../jw/subagents/core/skills/experiment-tracking/SKILL.md)。

研究执行会话首屏可直接发现跟进、对照、读取和独立复核。实验工具组还提供 `jw_research_revalidate`、`jw_research_study`、`jw_research_history`、`jw_prediction_watch` 和 `jw_research_package`。使用范围、输入样例及验收边界见 [科研工厂检查与交付](research-factory.md)。
