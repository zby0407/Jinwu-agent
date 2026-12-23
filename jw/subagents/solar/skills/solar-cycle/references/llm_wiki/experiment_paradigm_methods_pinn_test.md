---
id: kb_experiment_paradigm_methods_pinn_test_001
type: experiment_paradigm
title: "日冕磁场 PINN 的物理一致性：从已知场到 AR 13664 的独立验收"
source_type: literature
source_ref: "methods161 arXiv:2409.08124v1 摘要; methods152 arXiv:2310.17919v1 摘要、§2.1; methods110 arXiv:1303.6773v1 摘要、§1 Thomson 定理; methods158 doi:10.1038/s41550-023-02030-9 Nature Astronomy 摘要"
confidence: medium
status: canonical
valid_range: "NF2 类外推与矢势取旋度；不检验实际爆发触发或预警"
related_ids: ["kb_concept_methods_pinn_force_001", "kb_experiment_paradigm_methods_nlfff_001", "kb_concept_methods_energy_001"]
---

若以充分光滑的矢势取旋度构造磁场，连续散度恒零；导出到网格后差分与插值仍可能破坏它，且无散并不保证无力或边界正确。AR 13664 研究用 HMI 逐帧外推，报告能量变化与耀斑及 EUV 结构对应；这不是独立量热。

先用满足目标方程的已知平衡场锁定误差计算，在隐藏的体内点比较直接输出磁场、矢势输出和势场基线。不要拿有压力或流动平衡的稳态重联解去要求纯无力残差为零。再固定同一视场与边界时间，把两种表示用于活动区，保留独立 EUV 结构。

分开报自动微分与导出网格的散度、边界偏差、交叉能量项、自由能差及跨初值散布。若能量下降只在变裁边或顺序热启动时出现，复跑逐帧冷启动与相反顺序；若不稳，不能归因于太阳释能。
