---
id: kb_experiment_paradigm_methods_coherence_001
type: experiment_paradigm
title: "两条 EUV 光变的共同功率、相干和相位差怎么检验"
source_type: literature
source_ref: "methods160 doi:10.5194/npg-11-561-2004 摘要; methods159 doi:10.1175/1520-0477(1998)079<0061:APGTWA>2.0.CO;2 摘要与图1b–c说明; methods140 arXiv:1607.02008v1 摘要"
confidence: medium
status: canonical
valid_range: "有共同时间覆盖的两通道；须先约定相位正向、平滑核和有效区"
related_ids: ["kb_concept_methods_wavelet_001", "kb_concept_methods_timelag_001", "kb_experiment_paradigm_methods_registration_001"]
---

交叉小波功率会偏重单通道本身很强的区段。小波相干比较平滑后的交叉项与两路局部功率的归一关系；不平滑而直接用逐点复系数相除，模平方会恒为一。Grinsted 等给出红噪声蒙特卡洛范式，地球物理案例的显著阈值不能照搬太阳。

先把已知延迟副本送入管线核相位方向。用前段定核宽、频带和影响锥掩膜，在后段比较共同功率、相干连通域面积与圆周相位集中度。零对照一保留各路自相关但打散配对，二给两路注入同一曝光或指向扰动。

若只有公共扰动组能重现亮脊，优先查仪器；若稳定相位仅在一两个周期内出现，延迟仍有整周歧义。即使相干可信，也要用位置间距与独立速度检验传播，不能由相位箭头判定因果。
