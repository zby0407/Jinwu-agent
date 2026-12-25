---
id: kb_concept_diagnostics_dem_filling_001
type: concept
title: 从柱 EM 和线比密度反推视线深度与填充因子
source_type: literature
source_ref: "diagnostics240 doi:10.1088/0004-637X/694/2/1256 Tripathi 等 式(3)及填充因子误差讨论; diagnostics220 doi:10.3847/1538-4357/aa7415 摘要，50 条 EIS 环; diagnostics221 doi:10.3847/0004-637X/829/1/42 Hahn 等 摘要; diagnostics226 doi:10.3847/1538-4357/abcd91 摘要，EIS 与 CoMP 五区域"
confidence: medium
status: canonical
valid_range: 选定温带、近均匀光薄结构，柱量用 n_e²；不适用于混用体积 EM
related_ids: ["kb_concept_diagnostics_dem_measure_001", "kb_mechanism_diagnostics_dem_ratio_001", "kb_experiment_paradigm_diagnostics_dem_joint_001"]
---

假设只有一个密度为 n_e 的发光相占据几何柱深 L 的一部分 φ，则 EM_col≈φ n_e²L。观测首先给出有效深度 φL，不是 φ 和 L 各自的唯一值。若把投影环宽当 L，要写明圆截面、倾角和去卷积假设；对叠环或片状结构应给替代几何。

量纲例算而非实测：柱 EM 为 10²⁷ cm⁻⁵、线比密度为 10⁹ cm⁻³，对应有效深度 10⁹ cm。若独立几何只容许 5×10⁸ cm，会得到 φ=2；不要截成 1。先查背景是否多算、密度是否落在不敏感平台、柱深是否低估、EM 温带是否对应同一离子。

稠密细丝可对发射贡献过大，线比得到的有效密度不等于体积平均或均方根。Hahn 与 Savin 从谱线不均匀度到密度反差还需结构模型。并列背景方案、温带和几何的联合区间，不把某组环的填充范围当普遍先验。
