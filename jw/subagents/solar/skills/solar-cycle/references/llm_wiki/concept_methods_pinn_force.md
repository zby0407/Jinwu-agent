---
id: kb_concept_methods_pinn_force_001
type: concept
title: "日冕 PINN 的物理损失为什么不能唯一确定三维磁场"
source_type: literature
source_ref: "methods153 arXiv:2312.06823v1 摘要、§II 图1及式(5)附近；SOLIS 视线近似局限（公开片段）; methods158 doi:10.1038/s41550-023-02030-9 Nature Astronomy 摘要; methods152 arXiv:2310.17919v1 摘要、§2.1"
confidence: medium
status: canonical
valid_range: "静态非线性无力外推；不把连续帧解当时变 MHD 积分"
related_ids: ["kb_experiment_paradigm_methods_pinn_test_001", "kb_experiment_paradigm_methods_heights_001", "kb_concept_methods_energy_001"]
---

把位置映到磁矢量的网络可通过自动微分算旋度与散度。多高度研究的损失分别约束磁图差、散度及电流与磁场不平行的部分；力项按场强平方加稳定项归一。单位、弱场稳定项、采点和相对权重都会影响哪一项先被满足。常值场也可有零体残差，却不匹配活动区。

NOAA 11158 工作展示了逐帧拟合观测和无力条件的折中；二维已知平衡或稳态重联解是另一类验证题。仅有无力与无散项不包含感应方程、质量或能量演化，不能把相邻外推帧相减当直接测得的加热率。

同一边界上改变损失权重，报告原单位的磁图误差、独立网格残差和未用环段夹角。若几组损失类似而连接域分裂，明确多解；训练损失不是后验概率，也不是足以识别物理机制的证据。
