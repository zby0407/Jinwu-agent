---
id: kb_experiment_paradigm_flare_sota_benchmark_protocol_001
type: experiment_paradigm
title: 太阳耀斑预测双层基线与SOTA对标实验协议
source_type: literature
source_ref: "Shao et al. 2026 (arXiv:2608.19195v3); Camporeale & Berger 2025 (arXiv:2508.01114); Roy et al. 2025 (arXiv:2508.14107); Leakage-Audited SC24-25 Benchmark 2026 (doi:10.22541/essoar.15010619/v2)"
confidence: high
status: canonical
valid_range: 所有提出新机器学习/深度学习/多模态架构的太阳耀斑预测实验；尤其适用于在 JW-FD_V2、SWAN-SF、SuryaBench 等公开基准上宣称方法改进的研究
related_ids: [kb_experiment_paradigm_flare_baselines_001, kb_experiment_paradigm_flare_chronological_backtest_001, kb_experiment_paradigm_rare_event_metrics_001, kb_data_source_jw_fd_v2_001, kb_concept_flare_forecasting_sota_landscape_001]
---

在太阳耀斑预测实验中，仅击败气候率、持续性或“冻结轻量特征+线性分类器”等弱基线，**只能证明模型具有基本非平凡技能，绝不能得出“全面超越学界基线/达到前沿水平”的结论**。为杜绝“选错基线导致的虚假突破”，实验规划、自动实验与证据审查必须执行双层基线与同口径 SOTA 对标协议。

## 双层基线强制要求

1. **第一层：业务健全性基线（Sanity / Operational Floor）**
   - 训练期气候率（Climatology）、签发前已知耀斑历史持续性（Persistence）、简单可解释基线（McIntosh/区域分类或正则化逻辑回归）。
   - 作用：检验模型是否超越零成本/低成本业务底线，以及时间演化或视觉特征是否带来超过“活动区大小 + 当前磁状态 + 近期耀斑历史”的净增益（参照预注册检验 `doi:10.22541/essoar.15013060/v1`）。

2. **第二层：数据集强参照与前沿基线（Strong Published / SOTA Reference）**
   - 凡在公开基准数据集上开发新方法，**必须同时检索并纳入该数据集已发表的强基线**：
     - **JW-FD_V2**（`arXiv:2608.19195v3`）：表 9（非期刊旧版）的 `seed 3970` AR 隔离 8:1:1 切分下，$\ge$M1.0 24 h 强基线为 **Swin-B（TSS 0.6960 / ROC-AUC 0.9178）**、ViT-B/16（0.6801 / 0.9159）、ResNet-152（0.6611 / 0.9127）、29 维特征 SVM（0.6125 / 0.8757）。若实验改为时间向前切分（如训练 $\le$2022、测试 2024–2025）或使用压缩 MP4 缓存，必须：（a）先在官方 `seed 3970` 同口径下汇报以锚定学界位置；或（b）在自定义时间切分上**重训至少一个端到端强视觉/多模态基线（如 Swin-B / ViT-B/16 / 调优 GBDT+history）**作为真正强对照，不得仅与 `DeiT-Tiny(frozen)+logreg` 对比就宣称领先。
     - **SWAN-SF / SHARP MVTS**：须与调优 HGB/LightGBM、SolarFlareNet / 时序 Transformer（如 GCTAF）同口径比较，并核验 GOES 0.7 标度与 GOES-R 真实通量是否一致。
     - **SuryaBench / 多波段全日面**：须与 ResNet/AlexNet 及 Surya 1.0 LoRA（全日面 M/X TSS ~0.436）同口径对标。

## 必须核验的协议对齐项

- **切分隔离与泄漏审计**：区分 AR 隔离跨时段 vs. 严格时间向前（SC24→SC25）；报告泄漏风险（用相同模型比较随机与分组结果，不套用固定扣分）。
- **输入模态与物理保真度**：说明是否使用原始 600×600 PNG/FITS 还是 MP4 解码近似、$B_{\mathrm{th}}$ 饱和阈值（ScienceDB 的 JW-FD_V2 只发 800 G 档，其他来源另核后才可做 $B_{\mathrm{th}}$ 消融）、以及是否引入 AIA 多波段或 GOES XRS 实时序列。
- **因果延迟声明**：任何耀斑历史滞后特征（如 lag 144）须显式标明假设的到达延迟边界，并与无历史纯磁图/纯磁参数变体分开报告。
- **完整多指标与分层诊断**：必须同时报告 ROC-AUC、PR-AUC（附自然正例率）、固定开发阈值下的 TSS/HSS/FAR/Precision、校准指标（Brier/BSS、ECE）、**活动区 cluster bootstrap 95% CI**，以及**首发（prior quiet）vs. 再发（recurrent）**分层表现。

## 证据审查红线（反弱基线裁决）

证据审查子 Agent 在给出结论前必须核查：
1. 候选模型是否与该任务/数据集上**当前公认强基线**在匹配切分下比较？若只胜过冻结轻量特征或线性基线，结论必须限定为“相对受限低成本基线的内部改进”，禁止使用“全面领先/突破前沿”等表述。
2. 若测试集在多轮迭代中已被反复查看，必须降级标记为“受控开发后验证”，而非未触碰盲测。
