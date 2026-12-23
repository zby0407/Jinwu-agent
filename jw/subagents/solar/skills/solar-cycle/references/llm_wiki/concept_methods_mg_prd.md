---
id: kb_concept_methods_mg_prd_001
type: concept
title: "Mg II h/k 的部分频率再分布与横向转移该怎样拆开"
source_type: literature
source_ref: "methods118 arXiv:1306.0668v1 摘要; methods127 arXiv:1310.1926v2 摘要、§§2.1–2.2; methods204 https://press.princeton.edu/books/paperback/9780691163291/theory-of-stellar-atmospheres Hubeny & Mihalas ISBN 9780691163291 出版社简介，2014 出版/©2015"
confidence: medium
status: canonical
valid_range: "IRIS 诊断系列采用的模型原子与非 LTE 合成；非当前算力上限"
related_ids: ["kb_concept_methods_mg_velocity_001", "kb_mechanism_methods_halpha_001", "kb_experiment_paradigm_methods_synthetic_001", "kb_concept_atmosphere_prd_001", "kb_concept_instruments_mg_core_001"]
---

部分频率再分布（PRD）保留吸收和再发射频率之间的相关；完全再分布（CRD）忽略这层记忆。独立逐柱求解（1.5D）丢掉的是横向辐射耦合。这是两条不同的近似轴，不能把 1.5D PRD 和 3D CRD 的差全部算给 PRD。

IRIS 诊断系列第一篇在其大气中提出四能级加连续态的简化原子，并以一维 PRD 处理至发射峰、三维 CRD 处理中央凹陷作为当时的折中。第三篇给出逐柱 RH 合成的实例。这不是声称今日不可做三维 PRD，也不是让峰与中心任意拼谱。

先用同一柱比较 PRD 与 CRD，再在同一再分布假设下换空间维数；分别记录峰距、中央凹陷和横向反差。没有全三维 PRD 对照时注明交互项未定，不宣称得到全轮廓系统误差。
