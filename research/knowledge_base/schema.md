# Wiki 结构

每个生成页面都有 YAML frontmatter 和稳定 id。跨页链接使用兼容 Obsidian 的
`[[type/entry-id|title]]` 语法。

## 页面类型

- `concept`：精确定义及物理解释
- `mechanism`：科学主张、支持证据、反证和可检验预测
- `data_source`：采集方法、覆盖范围、校准和已知偏差
- `experiment_paradigm`：实验设计、指标和失效模式
- `hypothesis_template`：可复用的假设结构及适用条件
- `finding`：来自可追溯运行的可复用结果
- `counterexample`：削弱或限定已有主张的证据；可附最小复现脚本
  （`repro_script`）与数据切片（`repro_data`），供 `kb_repro_check` 沙箱快检
- `lesson`：技术失败、执行陷阱或可复用修复经验；不构成科学发现
- `verifier_probe`：可运行的 Python 探针（`purpose` + `script` + 最小自测样例
  `self_test`，可附内联样例文件 `files`）；`kb_probe_run` / `kb_probe_self_test`
  在一次性沙箱中执行，执行是 usage，不构成复现证据
- `benchmark_suite`：冻结的评测口径（`purpose` + `suite` + 可选 `script`）；
  口径的 SHA-256 指纹由代码重算，手写值一律被覆盖

## 口径（benchmark_suite）记账

`benchmark_suite` 的 suite 定义即"尺子"，其 canonical JSON 的 SHA-256 指纹随条目
存储。口径只能通过 `kb_caliber_change` 变更，且必须区分两种性质：

- `measure`（改尺子）：suite 定义必须改变，签发新指纹；旧口径下记录的结果仍归属
  旧指纹。
- `method`（改方法）：suite 定义必须保持不变，只允许替换打分脚本 `script`。

每次变更把新旧 suite、新旧指纹、变更性质与理由全量追加到
`entry_caliber_changes`（双记账），直接改写 suite（如手工导入 markdown）会被拒绝。
`kb_caliber_log` 读取完整变更记录。

## 生命周期

`candidate → canonical → deprecated/superseded`

原始运行日志和暂态任务产物属于 workspace/history。只有可复用、来源充分的结论才进入 Wiki。

执行类工具（`kb_probe_run`、`kb_probe_self_test`、`kb_benchmark_run`、
`kb_repro_check`）对 deprecated/superseded 条目和 grounding_blocked 条目一律拒绝执行；
每次执行只写一条 provenance 使用记录，不打开晋升门。
