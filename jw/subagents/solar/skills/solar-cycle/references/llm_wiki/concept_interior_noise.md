---
id: kb_concept_interior_noise_001
type: concept
title: "共享波场为什么让深流显著性偏高"
source_type: literature
source_ref: "interior016 arXiv:1406.5335v1 §2 式1–2、摘要 doi:10.1051/0004-6361/201423580; interior022 arXiv:0810.0284v1 摘要 doi:10.1086/595884; interior029 arXiv:1707.08803v1 摘要 doi:10.3847/1538-4357/aa7af0"
confidence: medium
status: canonical
valid_range: "有限观测时间、旅行时向量与其乘积；与几何系统差分开"
related_ids: ["kb_concept_interior_travel_001", "kb_experiment_paradigm_interior_deepcell_001", "kb_concept_interior_convection_001"]
---

不同距离、方位和相邻像素会重复使用同一段随机波场。把所有旅行时误差排成对角阵，会让一组近似重复的测量看起来提供了许多独立约束。Fournier 等还讨论旅行时乘积的协方差；研究流速功率不能把单次测时误差直接当成功率误差。

在相同窗和滤波下，从不重叠时间块或随机波场模拟估计完整协方差，按距离与纬带检查非对角项。对近奇异方向做截断或收缩，报告保留秩和阈值。另记真实流随时间演化带来的散布，不把它全部扣成测量噪声。

Böning 等在其 GONG 深流反演中指出，忽略相关性可能低估误差约 2–4 倍；这是案例警示，不能给所有地图统一乘一个系数。加长观测也不会消除固定的中心至边缘偏差。
