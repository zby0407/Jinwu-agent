---
id: kb_experiment_paradigm_methods_refinement_001
type: experiment_paradigm
title: "同一日冕波在三层网格上怎样估计观测收敛阶"
source_type: literature
source_ref: "methods101 arXiv:0804.0402v1 摘要、§II Basic Equations; methods103 arXiv:1611.05858v2 摘要、§II.1；表3后波衰减分量讨论（公开片段）; methods301 https://amrvac.org/md_doc_2examples.html MHD tests：Orszag–Tang、GEM"
confidence: medium
status: canonical
valid_range: "等比加密、相同物理时刻和光滑解；不以点值阶数评判间断"
related_ids: ["kb_experiment_paradigm_methods_dissipation_001", "kb_concept_methods_ct_001", "kb_experiment_paradigm_methods_outflow_001"]
---

先在均匀等离子体内放置小振幅斜向阿尔芬波，取固定波长、振幅、边界和终止相位。算网距 h、h/2、h/4 三组，将细解按变量守恒含义限制到共同单元，计算相邻两级差的同一范数 D₁、D₂。若主误差近似 C hᵖ，直接相除得 p≈log₂(D₁/D₂)；这是渐近假设下的自收敛估计。

保持相同 Courant 数得到时空合并误差，再单独减小时间步分离时间误差；有解析相位时另报相速与振幅误差。若差值近舍入噪声、非单调或相位恰巧绕回，换终时和更细一级，不报漂亮的单一阶数。

留出带激波的 Orszag–Tang 涡检查通量守恒、间断位置与积分误差。光滑波上达到设计阶，只说明那类解的离散表现，不说明电流片宽度已解析。
