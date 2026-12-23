---
id: kb_concept_methods_energy_001
type: concept
title: "自由磁能为负时如何定位非无散污染"
source_type: literature
source_ref: "methods110 arXiv:1303.6773v1 摘要、§1 Thomson 定理; methods155 arXiv:1508.05455v1 摘要"
confidence: medium
status: canonical
valid_range: "同体积、同法向边界的磁场与势场；能量以同一单位积分"
related_ids: ["kb_concept_methods_ct_001", "kb_experiment_paradigm_methods_nlfff_001", "kb_mechanism_magnetic_reconnection_001"]
---

满足无散且边界法向分量相同时，势场是磁能下界。把总场分为势场和余场，能量中还会出现交叉项；连续无散余场及其零法向边界使该项消失。离散体场不满足这些条件时，总能减势能不再自动等于余场的正定能量。

Valori 等展示过负自由能的非物理例子。检查各面净磁通和局地散度，统一势场求解域、网格与面积权重，分别积出两场能量、余场能量和交叉项；不要将负值截到零。非零交叉项也可能来自边界未配平，不能只归因于某个外推器。

对耀斑前后差分，若改变裁边、重采样或无散投影带来的能量改变量与所称释放量相当，先列系统误差包络，不以总能很大或模型收敛为释放证据。
