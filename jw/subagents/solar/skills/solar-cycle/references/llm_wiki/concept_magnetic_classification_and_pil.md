---
id: kb_concept_magnetic_classification_and_pil_001
type: concept
title: 活动区磁场分类（Hale/McIntosh）与强梯度磁中性线（PIL）前兆
source_type: literature
source_ref: "Schrijver 2007, ApJL 655, L117; Bobra & Couvidat 2015, ApJ 798, 135; Toriumi & Wang 2019, LRSP 16, 3; Wu et al. 2026 (arXiv:2602.16264); Li et al. 2026 (arXiv:2601.22811)"
confidence: high
status: canonical
valid_range: 活动区耀斑发生率统计、可解释物理基线构建与SHARP/JW-FD磁特征物理解释
related_ids: [kb_concept_solar_active_region_001, kb_data_source_hmi_sharp_001, kb_data_source_jw_fd_v2_001, kb_data_source_noaa_solar_region_summary_001]
---

活动区的耀斑爆发潜力高度集中于磁场复杂、强剪切的**磁极性反转线（Polarity Inversion Line, PIL）**附近。现代耀斑预测的可解释物理特征主要源自三大体系：

## 1. 经典形态与磁分类（NOAA SRS 基线输入）
- **Mount Wilson / Hale 磁分类**：$\alpha$（单极）、$\beta$（双极）、$\gamma$（多极混杂）、$\beta\gamma$、**$\delta$ / $\beta\gamma\delta$**（正负相反磁极本影共享同一半影）。绝大多数 X 级与大 M 级耀斑源自含 $\delta$ 结构的活动区。
- **McIntosh 三字母分类（Zpc）**：分别编码黑子群长度与形态（Modified Zurich 类）、最大黑子半影形态与尺度、以及群内黑子分布致密度；历史统计表（如 Bloomfield/Bornmann）构成经典的低成本可解释耀斑概率基线。

## 2. 定量强梯度 PIL 与非势磁特征（SHARP / JW-FD）
- **$R$-value（Schrijver 2007）**：紧邻高梯度 PIL 狭窄带内的总无符号视线向磁通（$\log_{10} R$）；多项 2025–2026 可解释机器学习与 SHAP 研究（`arXiv:2601.22811`、`arXiv:2602.16264`）一致确认 `R_VALUE` 与 `TOTUSJH` 为最强单特征前兆之一。
- **电流螺度与磁自由能代理**：总无符号电流螺度（`TOTUSJH`）、总无符号垂直电流（`TOTUSJZ`）、强场区平均剪切角（`SHRGT45`）、净电流中性化偏离与 JW-FD 中的 13 维磁中性线长度/曲率/弯曲能特征。
- **物理边界**：所有光球磁参数均受临边投影与 LoS/矢量反演噪声影响，且衡量的是“储能与复杂度”，不直接给出精确爆发倒计时。
