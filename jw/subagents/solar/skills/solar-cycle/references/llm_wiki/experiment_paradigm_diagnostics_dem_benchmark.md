---
id: kb_experiment_paradigm_diagnostics_dem_benchmark_001
type: experiment_paradigm
title: 双峰 DEM 恢复盲测：解算器失败还是温度信息不足
source_type: literature
source_ref: "diagnostics217 doi:10.1007/s11207-015-0790-0 Aschwanden 等 摘要，11 方法模拟; diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要; diagnostics214 doi:10.1051/0004-6361/201117576 Hannah & Kontar 摘要及引言末正则化讨论; diagnostics216 doi:10.1088/0067-0049/203/2/26 Guennou 等 II 摘要"
confidence: medium
status: canonical
valid_range: 合成计数与实测留出通道的分层验证方案；不宣称已复现实验
related_ids: ["kb_concept_diagnostics_dem_resolve_001", "kb_concept_diagnostics_dem_inverse_001", "kb_experiment_paradigm_diagnostics_dem_hot_001"]
---

目标是给定响应和噪声下能否区分两个温度成分，不是比较算法画出的峰数。已有 11 方法比较使用多种仪器组合；输入信息量不同，不能直接当成同条件排行榜。

1. 预先分开生成真值和反演字典。生成单峰、宽偏峰、强弱双峰和连续背景，按完整温度分布族与活动区划分开发和盲测集。将响应作共模增益、通道退化和原子数据扰动，再按实际曝光生成计数与缺测；另保留无噪声同核对照。
2. 在相同有效通道上比较等温或单宽峰、平滑正则和非负线性规划。只在开发集固定温格、选参和峰检测规则。另做加入 XRT 的增量试验，不让其与算法更换同时发生。
3. 逐信噪与峰间距报单峰误拆率、双峰漏检率、温带 EM 偏差和区间覆盖，实测以留出通道的预测残差补充。单峰也常被拆开，或增益仅在生成和反演共用字典时成立，就不支持真实双温分辨。
