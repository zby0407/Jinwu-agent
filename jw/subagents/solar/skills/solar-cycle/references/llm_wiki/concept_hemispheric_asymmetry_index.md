---
id: kb_concept_hemispheric_asymmetry_index_001
type: concept
title: 半球不对称指标
source_type: literature
source_ref: "Norton, Charbonneau & Passos 2014, SSR 186, 251; Veronig et al. 2021, A&A 652, A56"
confidence: high
status: canonical
valid_range: 南北半球太阳黑子数、黑子面积或极区磁通的绝对差与归一化不对称度计算
related_ids: [kb_concept_hemispheric_asymmetry_001, kb_data_source_hemispheric_sunspot_001, kb_experiment_paradigm_hemispheric_asymmetry_001]
---

量化南北半球太阳活动不对称常用两类互补指标，分析时必须同时报告以避免极小期除零畸变：

1. **绝对不对称度（Signed Difference）**：$\Delta = N - S$，保留物理通量/黑子数量级，极小期噪声自然趋零，适合评价绝对主峰贡献。
2. **归一化不对称指数（Normalized Asymmetry Index）**：$A = \frac{N - S}{N + S} \in [-1, 1]$，便于跨周期相对比较；但在活动周极小期当 $N + S \to 0$ 时会产生剧烈方差爆炸与 $\pm 1$ 假尖峰。

## 规范要求

使用归一化指数 $A$ 时必须声明分母平滑窗口或最小活动阈值（如 $N + S \ge 10$），并在低活动月与绝对差 $\Delta$ 并列报告；同时可计算南北序列互相关滞后 $\tau_{NS}$ 以量化半球相位差。
