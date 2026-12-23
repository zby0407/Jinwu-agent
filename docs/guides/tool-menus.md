# 金乌工具菜单与兼容调用

Codex 会话启动、恢复或切换模型时按宿主确认的角色过滤金乌工具。每轮开始前，宿主按当前会话与工作区的授权重置菜单。普通研究会话默认 8 个查询工具，Bot 默认 7 个常用工具，另各有 1 个 `jw_load_tools` 入口。计数不含 Codex 自带工具和外接服务。

`jw_load_tools` 只更新目录，不执行目标操作。`group` 传工具名可单独加载，也可指定 `solar`、`data`、`memory`、`wiki`、`benchmark`、`literature`、`flare`、`branches` 或 `release` 等组。例如先加载 `solar`，再直接调用 `jw_solar_list_user_datasets`。`current` 恢复本轮起始菜单。加载与业务调用分开进行，不要并发发送。

接单会话增加执行端的查询、进度和完成工具。`/swarm` 先审方案时不提供启动入口；自动通知不授予派发权限。Bot 定时管理轮次仅允许 `jw_bot_schedule`，普通轮次不能加载该工具。菜单不是鉴权，原工具仍核对会话、工作区、派发、通知和专家白名单。

此功能使用 Codex 的 `mcp_tool_list_changed` 开发特性，已在 0.172.0 上验证。若更新运行时后刷新异常，设置 `JW_MCP_STATIC_TOOLS=1` 并重启后端，可回退到按角色过滤的静态目录，不必打开旧作业接口。`mcpServerStatus/list` 可能使用新进程，不能据此判断活跃会话刚加载了哪些工具。

## 统一查询

| 入口 | 列表 | 详情 |
| --- | --- | --- |
| `jw_bot_tasks` | 保留状态、优先级、执行会话、关键词及数量过滤 | `task_id` |
| `jw_bot_swarms` | 保留状态及数量过滤 | `swarm_id` |
| `jw_solar_list_user_datasets` | 保留标签、关键词及数量过滤 | `dataset_id` |

省略编号时返回列表；指定编号时只查详情，非法或空字符串不回退。旧详情名和独立作业 `jw_subagent_start`、`jw_subagent_wait`、`jw_subagent_status` 仍在底层注册。正常委派使用原生 `spawn_agent`、`wait_agent`。必须处理旧作业时，在启动后端前设置 `JW_MCP_COMPAT_TOOLS=1`，恢复默认时取消该变量并重启后端。兼容模式不改变角色限制或 ChatGPT 订阅禁用项。

## 专家

调用 `jw_subagent_spec(agent="solar-data")` 加载专家调用入口，同时返回 6 个起始工具的参数和其他分组的数量。指定 `group="cycles"` 只查看太阳周期工具，`group` 也可传具体工具名；`group="all"` 返回完整角色说明与参数。分组只改变展示，不修改原有 YAML 白名单。静态模式和直接 Python 调用保留完整返回。

通过 `jw_subagent_spec` 查看当前专家的参数，再用 `jw_specialist_tool_call` 调用。`solar-experiment` 的预注册协议用 `automatic_experiment_create_preset_design` 和 `automatic_experiment_prepare_preset_attempt`，参数为 `run_id` 和 `preset`（`silso_morphology`、`sc26_forecast` 或 `polar_forecast`）。两步均按预设映射回原协议并核对白名单，自定义实验仍走原入口。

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
