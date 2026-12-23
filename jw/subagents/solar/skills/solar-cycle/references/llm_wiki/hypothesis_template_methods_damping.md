---
id: kb_hypothesis_template_methods_damping_001
type: hypothesis_template
title: "振幅依赖能否区分非线性阻尼与线性共振吸收"
source_type: literature
source_ref: "methods156 arXiv:2106.12243v1 摘要; methods148 arXiv:1903.05437v1 摘要; methods206 doi:10.1017/CBO9780511791277.004 Gregory 第3章 Summary"
confidence: medium
status: canonical
valid_range: "可测横向振幅和阻尼比的 AIA 环振荡；仅比较指定两模型"
related_ids: ["kb_concept_methods_seismology_001", "kb_concept_methods_evidence_001", "kb_mechanism_atmosphere_damping_001"]
---

将衰减时间与周期之比作为阻尼比，和振幅联合考察。Arregui 比较两类模型在该平面上的边缘似然，在 101 个 AIA 例子中，多数偏向所试非线性模型。不是所有事件有强证据，也不意味着共振吸收从未参与。

关键混杂是大振幅更容易被发现、长衰减更容易被时间窗截断，且振幅和衰减由同一拟合给出。向实测背景注入两种模型的位移曲线，复跑选环和拟合，保留未检出及只得衰减下限的样本，估联合误差。

按活动区留出，用相同选择函数和先验范围比较不同振幅段的阻尼比分布。若校正截断后两模型排序反转，不能将原偏好写成确定的耗散定律。仍有区分时，优先取得横向结构独立约束再缩小模型域。
