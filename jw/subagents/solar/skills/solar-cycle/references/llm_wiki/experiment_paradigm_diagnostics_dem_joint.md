---
id: kb_experiment_paradigm_diagnostics_dem_joint_001
type: experiment_paradigm
title: 用同离子近红外和极紫外检验电子密度
source_type: literature
source_ref: "diagnostics226 doi:10.3847/1538-4357/abcd91 摘要，EIS 与 CoMP 五区域; diagnostics225 doi:10.3847/1538-4357/aadfdd Yu 等 摘要，pragmatic 与 full Bayesian; diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna 等 摘要，2007–2022 观测; diagnostics223 doi:10.1051/0004-6361:200810143 Young 等 A&A 495，在线2008；摘要、§§5.1–2、Fig.23 讨论"
confidence: medium
status: canonical
valid_range: 共视 EIS 与 CoMP Fe XIII，谱线响应、背景和时空配准可追溯；检验方案
related_ids: ["kb_mechanism_diagnostics_dem_ratio_001", "kb_concept_diagnostics_dem_errors_001", "kb_concept_diagnostics_dem_filling_001"]
---

同离子有助减少不同电离级采样不同温区的混淆，但未必采样同一几何体。已发表对比在重点分析的五个区域得到 log₁₀(n_e/cm⁻³) 约 8.2–8.6，密度符合到约 10%；部分近红外视线中环贡献不到四分之一，背景扣除影响很大。这不是普适精度保证。

1. 按整次共同观测划分开发与留出，冻结环脊、两侧背景和无环对照。逐扫描列对齐时段，把两套数据降到共同空间尺度，近红外与 EUV 各自按对应碰撞和辐射激发模型计算。注明采用线心还是积分量。
2. 基线为各自单线比无背景扣除，依次加入局部背景、多线联合和共享原子速率误差。用留出区配对 log 密度差、区间覆盖及不可诊断比例比较，按环而非像素重抽。
3. 若一致性只靠挑选背景窗或剔除低对比样本获得，拒绝跨波段稳健性的主张。即使一致，也不能排除共享原子模型的共同偏差。
