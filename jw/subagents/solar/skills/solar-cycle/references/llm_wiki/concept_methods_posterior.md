---
id: kb_concept_methods_posterior_001
type: concept
title: "偏振反演中的后验、可辨识性和模型失配"
source_type: literature
source_ref: "methods143 arXiv:0709.0596v1 摘要、§1 Introduction; methods206 doi:10.1017/CBO9780511791277.004 Gregory 第3章 Summary; methods147 arXiv:2108.07089v2 摘要、§1 Introduction"
confidence: medium
status: canonical
valid_range: "有明确噪声模型、参数先验和谱线前向算子的 Stokes 诊断"
related_ids: ["kb_concept_methods_weak_field_001", "kb_concept_methods_evidence_001", "kb_experiment_paradigm_methods_sbc_001"]
---

观测是带误差的 I、Q、U、V 光谱，不是磁场。给定大气模型，后验由先验与数据似然相乘后归一。采样是否正确、观测是否能把两种大气分开、真实太阳是否在模型族内，是三项独立判断。优化器找到的最小残差不回答后三者。

设拟合磁场与填充因子，同时允许波长零点、杂散光和噪声变化。要报磁场约束，应在联合后验中对这些干扰量边缘化，而不是固定到最优值再读误差。检查联合样本中的长脊和分离峰；跨峰均值可能对应几乎不被支持的谱。

做两次挑战：换物理上允许的先验看目标量是否被推移；将样本正演至留出的谱线或翼部，看不对称残差是否持续。前者敏感表示信息有限，后者失败优先查前向模型。任一项都不能靠多跑几步优化自动解决。
