---
id: kb_concept_methods_alias_001
type: concept
title: "AIA 的一分钟振荡能否由十五秒脉动混叠而成"
source_type: literature
source_ref: "methods316 https://iris.lmsal.com/itn32/introduction.html ITN32 §§1.2–1.3 Missions / co-aligned data cubes; methods132 arXiv:1703.09824v1 摘要、§I.1–I.2; methods130 arXiv:1410.8162v1 摘要"
confidence: medium
status: canonical
valid_range: "12 秒严格等间隔、瞬时取样的余弦反例；真实观测须逐曝光复查"
related_ids: ["kb_concept_methods_window_001", "kb_data_source_methods_gbm_001", "kb_experiment_paradigm_methods_qpp_test_001"]
---

ITN32 给出 AIA 七个 EUV 波段名义 12 秒节拍。假设单波段严格在 t=12n 秒取样，15 秒和 60 秒两种频率之和恰为每 12 秒一周。于是 cos(2πt/15)=cos(2πn−2πt/60)=cos(2πt/60)。任意增加同一网格上的样本或补插值，都无法分开这两种零初相的信号。

这是假想注入，不是说已有 AIA 事件就是混叠。选 15 秒是因为更快的射电和硬 X 射线观测曾在 1998 年报告该量级的脉动，那次事件并无同期 SDO。固定长度曝光会分别衰减两种振幅；振幅未知时，仍可能通过重新缩放混淆。

检验新事件应使用实际曝光起止积分两种候选，比较相位残差，并查独立高节拍仪器。只删去原网格中的帧不破坏上述相等；偏离网格的真实时刻才可能破简并。不同波段有形成延迟，不可把交错的两通道当作单通道倍频采样。
