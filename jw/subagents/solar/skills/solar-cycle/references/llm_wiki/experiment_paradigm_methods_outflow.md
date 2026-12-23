---
id: kb_experiment_paradigm_methods_outflow_001
type: experiment_paradigm
title: "日冕顶边“无反射”是否改变磁结构离域"
source_type: literature
source_ref: "methods109 arXiv:2501.17995v1 摘要、§I（扩域对照）; methods201 doi:10.1017/CBO9780511791253.008 LeVeque 第7章 pp.129–138 章页; methods202 doi:10.1007/978-3-662-03490-3_2 Toro 第2章 pp.41–85 章摘要; methods207 doi:10.1017/CBO9780511616945.008 Goedbloed & Poedts 第7章 Summary"
confidence: medium
status: canonical
valid_range: "特征边界、单流体 MHD；波包与携带电流的整体出流分开测试"
related_ids: ["kb_experiment_paradigm_methods_refinement_001", "kb_experiment_paradigm_methods_emergence_001"]
---

双曲系统的边界信息按相对边界的特征传播方向区分。对向外波不给额外反射，不等于正确知道域外送回来的应力。幽灵单元是实现位置，不是物理边界条件；均匀介质的小振幅波测试也不能包办结构化日冕。

LaRe3D 的研究用扩域计算对照不同速度下球形磁结构穿界，发现“无反射”处理仍能引入明显差异。复核时先在均匀场发斜波包，测返回与入射扰动能量之比；再保持小域初态和网距，将扩域外边移到评估时段内信号无法往返之处，比较公共域场、应力与磁能流。

用波包调参，留出不同外流速度和场倾角。若波反射弱但结构逸出时内域能量偏离扩域解，否定该边界对这类出流足够的假设。扩域初态本身不唯一，仍需改变外部背景复查。
