---
id: kb_mechanism_diagnostics_drift_beam_001
type: mechanism
title: III 类射电暴起始频率与电子束失稳距离
source_type: literature
source_ref: "diagnostics101 doi:10.1007/1-4020-2814-8 第15章 Interplanetary Radio Bursts §§2–3.1（pp.307–317）; diagnostics103 doi:10.1088/1674-4527/14/7/003 §§2.1.3、2.3、2.4.1–3、3.2、4.2、5.3–4; diagnostics104 doi:10.1051/0004-6361/201423731 §§1–2，式(1)–(2)"
confidence: medium
status: canonical
valid_range: 沿外向磁通管注入的非热电子束；等离子体辐射假设下的首次可见频率
related_ids: ["kb_concept_diagnostics_drift_lanes_001", "kb_concept_diagnostics_drift_speed_001", "kb_mechanism_diagnostics_drift_striae_001", "kb_concept_diagnostics_drift_harmonics_001"]
---

观测到的起始频率，是在给定带宽、采样和背景门槛下第一次辨认出这条 III 类谱迹时的频率。由它换算出的密度首先属于发射区。加速区可以更深：若电子刚注入时速度分布随速度递减，尚不具备束驱动增长所需的正斜率，不能假设一注入便产生射电信号。

快电子先到，慢电子随后，局地速度分布可在共振速度附近形成正斜率。增长超过阻尼后，郎缪尔波才会增强；非线性转换和电磁波逸出又是后续条件。Ratcliffe 等把电子输运、膨胀稀释与波演化联立，说明为何要分别建模注入和可见辐射。模拟中能产生某条谱迹不等于实际测得注入函数。

在同一向外递减的密度背景和同一辐射阶次下，若失稳前路程变长，预期首发频率降低。要区分路程变化与漏掉微弱高频前段，可对同一批孤立事件逐级改变检出门槛并核对邻接高频记录。若起点随门槛大幅移动，先报告可见性敏感范围。首个点已在接收机高频边缘的，最高发射频率只有下限，不能据此排定加速高度。
