---
id: kb_concept_forecast_wording_risk_001
type: concept
title: 趋势判断、预测与官方预报的表述边界
source_type: literature
source_ref: "NASA CCMC Flare Scoreboard; Camporeale & Berger 2025 (arXiv:2508.01114); Solar-Cycle Co-Scientist evidence wording contract"
confidence: high
status: canonical
valid_range: 所有向研究人员或外部读者输出的太阳活动周展望、耀斑概率评估与方法对比报告
related_ids: [kb_concept_evidence_classes_001, kb_experiment_paradigm_evidence_scoring_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

科研分析报告中的措辞必须与证据等级严格匹配，避免制造“官方业务预报”或“全面突破学界前沿”的误导：

## 三类表述红线

1. **研究趋势判断 $\neq$ 官方业务预报**：
   - 系统产出属于“基于历史档案与声明协议的科研分析/回测评估”，**不得**伪装为 NOAA/SWPC 或空间天气中心发布的官方实时预警；
   - 任何概率预测必须附签发时点、预报窗、校准状态与适用范围。
2. **内部基线改进 $\neq$ 突破学界前沿（SOTA）**：
   - 若仅在自定义切分上击败冻结轻量模型或逻辑回归，须明确写为“相对受限内部基线的改进”；
   - 仅当在同一公开基准、同切分口径下正面超过已注册 Tier-2 强基线（如 JW-FD_V2 Swin-B）并附独立置信区间时，方可讨论前沿竞争力。
3. **经验统计关联 $\neq$ 物理因果证明**：
   - 避免使用“证明了某物理机制决定爆发/峰值”，改用“在给定样本与协议下，观测证据支持/倾向于与机制 X 一致，仍待实验 Y 进一步区分”。
