---
id: kb_experiment_paradigm_flare_baselines_001
type: experiment_paradigm
title: 耀斑预测气候率、持续性与双层强基线规则
source_type: literature
source_ref: "Camporeale & Berger 2025, Space Weather, doi:10.1029/2025SW004546 (arXiv:2508.01114); Shao et al. 2026, Universe 12(9), 281 (arXiv:2608.19195)"
confidence: high
status: canonical
valid_range: GOES阈值全日面或活动区概率预测；基线必须区分“业务底线基线”与“数据集强SOTA基线”，并使用与候选相同的历史可用信息与切分协议
related_ids: [kb_data_source_swpc_flare_forecast_archive_001, kb_data_source_jw_fd_v2_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001, kb_experiment_paradigm_probabilistic_calibration_001, kb_experiment_paradigm_rare_event_metrics_001]
---

复杂耀斑模型必须在同一预测实例与切分协议下接受**双层基线**检验，既不能跳过零成本业务底线，也不能仅靠击败弱内部基线就宣称达到学界前沿。

## 第一层：业务底线与可解释基线（最低配置）

- **气候率**：只从每个训练折计算，绝不使用测试期事件率；
- **持续性**：仅用签发前已结算耀斑历史，窗口和缺测处理在实验前固定；
- **简单可解释模型**：存在 SRS 或磁特征时加入 McIntosh/区域分类或正则化逻辑回归；
- 所有概率基线同样接受 Brier/BSS 与可靠性校准评价。

## 第二层：数据集强参照与前沿基线（SOTA 对标）

- 当在公开基准数据集（如 **JW-FD_V2**、SWAN-SF、SuryaBench、SDOBenchmark）上提出深度学习或多模态模型时，必须检索并纳入该数据集**已发表的强基线**（例如 JW-FD_V2 官方 `seed 3970` $B_{\mathrm{th}}=800\text{ G}$ 24 h $\ge$M1.0 四模型基线：SVM TSS 0.6125、ResNet-152 0.6611、ViT-B/16 0.6801、**Swin-B 0.6960 / ROC-AUC 0.9178**）；
- 若实验采用自定义时间切分（如逐年向前 SC24→SC25），必须在该切分上**重训至少一个端到端现代强基线**（如 Swin-B / ViT-B/16 / 调优 GBDT+history），或在官方切分上补跑同口径对照；
- **禁止将冻结轻量视觉嵌入+逻辑回归（如 DeiT-Tiny+logreg）作为“最强学界基线”**；若复杂模型仅胜过此类受限弱基线，结论必须明确限定为内部受限对照，不得宣称全面领先或突破 SOTA。

活动周相位或总体活动水平可以作为条件气候率，但分层规则必须在训练数据中确定，并与无条件气候率同时报告，避免把更细分的事后分组当作独立技能。

