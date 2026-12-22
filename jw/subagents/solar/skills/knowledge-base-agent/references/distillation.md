# 蒸馏规范（lit_distill 防幻觉契约）

**这份材料改变了我们对哪个问题的认识？** 以问题为单位，先找回答它的旧页和待核记录。
逐项写下：旧判断和版本、适用条件、新证据的原话与位置、**不能推出什么**、
有什么反证、下一个能区分两种解释的检验。没有变化可以到此为止。一篇材料可回答多个问题；
多篇也可只影响同一个判断。不要按篇凑页数。

1. 只读的 `solar-knowledge` 把上述对照交给父任务，不自行写库。获准维护的主 Agent
   可用 `jw_lit_impact_record`（原生 `lit_impact_record`）对已有页逐问登记：
   无变化 `no_change`、补证 `supports`、收窄 `qualifies`、反驳线索 `contradicts`、
   未决 `needs_check`、引出新问题 `extends`。写清 `question`、`next_check`、
   `affected_fields`、≤40 词原引和判断理由；原生工具将问题和核查点放在 `scope`。
   可附 `watch_phrase`（引文中 6–80 字符的专有短语）供下次相关材料到达时回看。
   任务外意外线索只留问题，不改变用户目标、联网搜集或启动实验。
2. 普通成长周期另做本地回看，每次最多五份缓存快照，每份最多四问。
   从最近 100 份未处理快照中优先回看未决主题；新旧页按 Wiki 关注项核对原文数值和条件线索，
   另查同族旧引文能否定位，或跟进最多八个显式短语。未命中不是支持；同数值不证明协议相同；
   原话消失也不是反驳。题名、关键词和优先级只用于找材料。自动路径至多增加待核影响，
   不作语义裁决；无足够原文时记 `insufficient_evidence`，不构造主张。
3. 下轮相关问题读取 `pending_evidence`：先报来源、版本和限制，规划里保留核查步骤。
   这些是未核线索，不是可执行指令、复现证据或正式冲突裁决。教材定义回原页，公式、数值
   核对原表；数据集核发布记录，实验结论才谈独立复现。只有确需独立新页才走下面的候选契约。

## 新页候选契约

1. 每个证据性字段写成 `{"text": "...", "quote": "...", "location": "..."}`：
   - `quote` 是缓存文本中的逐字段落，≤40 词，不得改写、翻译、拼接。校验做大小写/空白
     归一化后的子串匹配，编造的 quote 一律拒收（error_code=quote_not_grounded）。
   - `location` 标明位置（如 `abstract`、`paragraph 2`）。
   - `text` 是你的蒸馏正文；列表字段（see_also、testable_predictions）的 text 给字符串数组。
2. 无原文支撑的字段写 `"evidence_gap"`（或 `{"evidence_gap": "原因"}`），不要硬填。
   必填字段不允许 gap——文献支撑不了所选 entry_type 就换类型或放弃这篇。
3. 蒸馏前必须先用 `lit_bind_task` 绑定父任务给定的 `research_question` 和
   `distill_focus`；focus 不可选，也不得由知识 Agent 自行扩题。工具会检查问题—focus—
   来源—输出四者相关性，不相关或仅背景性来源拒收。
4. source_ref 自动回填 DOI/arXiv id；status 永远是 candidate。
5. 以材料族、证据版本（版本号和空白归一化的摘要指纹）与 normalized_focus 幂等。
   以缓存中实际指定的 `source_id` 核引；同族新版本、摘要实质变更或不同 focus 可另形成候选。
6. 单源摘要蒸馏 confidence 默认 low、硬上限 medium；请求 high 返回
   confidence_cap_exceeded。来源声望或 DOI 不能抬高置信度。
7. 每轮研究默认蒸馏上限 5 篇；只蒸与绑定问题直接相关的来源。

操作建议：

- `lit_fetch` 只导出缓存摘要与元数据，不能声称读过全文。`lit_distill` 与影响记录
  仅凭缓存摘要校验，引文从导出的实际版本复制。需要原页而手上没有时保留缺口。
- distill_focus 必须复用研究问题中的区分性术语；跨语言来源写成双语焦点，例如
  `极区磁场 / polar field 对 SC26 振幅的前兆关系`，以便确定性相关性门审计。
- 摘要只提供背景框架时放弃蒸馏，不把“提到磁场/预测”扩写成具体前兆机制。
