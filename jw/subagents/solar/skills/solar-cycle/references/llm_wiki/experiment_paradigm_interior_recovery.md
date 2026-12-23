---
id: kb_experiment_paradigm_interior_recovery_001
type: experiment_paradigm
title: "给太阳反演做盲注入：多薄的异常仍能分辨"
source_type: literature
source_ref: "interior002 arXiv:astro-ph/9905107v1 §2.1–2.2，式1及 SOLA 权衡项 doi:10.1046/j.1365-8711.1999.02785.x; interior015 arXiv:astro-ph/9702162v1 摘要; interior005 arXiv:1902.10390v1 摘要; interior089 https://phys.au.dk/~jcd/solar_models/ 2018-02-16，Problem with Ledoux discriminant"
confidence: medium
status: canonical
valid_range: "同模集、已知结构核和频率不确定度；验证线性分辨率而非太阳真值"
related_ids: ["kb_concept_interior_sola_001", "kb_mechanism_interior_overshoot_001"]
---

先把参考模型间的差投到观测空间，留一组模型只作检验。校准组用宽峰、窄峰和纯密度扰动分别生成频差，另加惯量缩放的平滑表层项与按实测协方差抽取的噪声。只掌握对角误差时另做相关误差敏感性试验。

冻结正则化、核宽和可报告半径。盲组比较零扰动、固定宽核基线和候选 SOLA 解，报告峰位偏移、假峰率、区间覆盖、交叉项贡献。比较对象是实际平均核卷积后的输入，另列相对未卷积峰的衰减。

如果纯密度扰动也能造出同号声速峰，不能定位该异常。用生成数据的同一个核做反演仅检验实现；另用独立模型的正演频率复查线性化偏差，缺正演时明确停在合成试验。
