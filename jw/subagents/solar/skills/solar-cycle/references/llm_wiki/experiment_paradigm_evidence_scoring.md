---
id: kb_experiment_paradigm_evidence_scoring_001
type: experiment_paradigm
title: 假设证据评分与降权规则
source_type: literature
source_ref: "Solar-Cycle Co-Scientist design §4.9; Shao et al. 2026 (arXiv:2608.19195); Camporeale & Berger 2025 (arXiv:2508.01114)"
confidence: high
status: canonical
valid_range: 独立证据审查子Agent对科学假设与实验报告的七维评分、五级裁决与置信度降权
related_ids: [kb_concept_evidence_classes_001, kb_concept_small_cycle_sample_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001, kb_experiment_paradigm_conflict_review_001, kb_concept_forecast_wording_risk_001]
---

独立证据审查子 Agent 必须构建支持证据、矛盾证据与模糊证据矩阵，从数据支撑、模型一致性、物理合理性、反例压力、不确定性、可检验性与措辞风险七个维度进行评分，并输出五级裁决（强支持 / 支持 / 模糊 / 不支持 / 反驳）。

## 强制置信度降权触发条件

命中下列任一条时，必须下调结论强度并显式记录原因：

1. **弱基线/漏强基线陷阱**：在公开基准（如 JW-FD_V2、SWAN-SF、SuryaBench）上仅击败气候率、持续性或冻结轻量模型线性探针，而未对标已发表 Tier-2 强基线（如 JW-FD_V2 Swin-B TSS 0.6960）；
2. **切分或标签口径混用**：混淆 AR 隔离与时间向前切分、混淆 GOES 0.7 标度与 GOES-R 真实通量、或使用 MP4/JPEG 压缩近似替代原始 PNG/FITS 却未声明；
3. **多次查看测试集**：同一测试期在多轮调参/模型迭代中反复检查，须降级标记为“受控开发后验证”，不可宣称盲测；
4. **小样本或单代理依赖**：直接极区场仅 4–5 周期、X 级耀斑仅由极少数活动区主导、或消融显示结论完全依赖 F10.7 等单一漂移代理；
5. **显著失效切片被均值掩盖**：聚合 TSS/AUC 较高但静默后首发（prior-quiet）、临边区域或特定年份严重失真，或概率校准（Brier/ECE）恶化；
6. **缺少可证伪条件或存在未裁决反例**：无明确反驳判据，或与已登记 `counterexample` 冲突尚未解决。

每次审查结束必须给出引用到的 Wiki ID 与最具区分力的下一步检验实验。
