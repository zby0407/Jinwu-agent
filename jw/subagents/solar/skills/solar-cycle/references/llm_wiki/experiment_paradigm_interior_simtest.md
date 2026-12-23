---
id: kb_experiment_paradigm_interior_simtest_001
type: experiment_paradigm
title: "辐射 MHD 黑子模型要同时通过哪些观测检验"
source_type: literature
source_ref: "interior069 arXiv:1203.0534v1 摘要 doi:10.1088/0004-637X/750/1/62; interior055 arXiv:2004.03940v1 摘要 doi:10.1051/0004-6361/202037852; interior093 https://download.hao.ucar.edu/pub/rempel/sunspot_models/Fine_Structure/Readme Readme: Data format, caveats 1–5; interior053 arXiv:1801.08983v1 摘要、图1及样本选择 doi:10.1051/0004-6361/201732528"
confidence: medium
status: canonical
valid_range: "指定顶边界与网格的 MURaM 模拟；需合成谱和同口径观测"
related_ids: ["kb_data_source_interior_snapshots_001", "kb_concept_interior_jurcak_001", "kb_mechanism_interior_evershed_001", "kb_experiment_paradigm_methods_synthetic_001"]
---

Rempel 的分辨率和顶边界研究发现半影展宽受顶边界影响。Jurčák 等把非灰模拟做成 Hinode 式合成偏振观测，在所测模型中，内边界磁性和 Evershed 流向未能同时符合观测。再现一张相似的连续谱图不够。

按顶边界、网格与初始磁通登记各算例。固定谱线、视角、点扩散、光谱采样和反演配置；先以原生网格作无退化基线，再经合成谱和同样反演。用一组算例锁定静日归一与细丝检测，留出其余边界设置。

联合比较半影宽度、独立强度边界上的垂直场、径向流向及反极性面积。若增强水平场只改善流向却使边界场超出观测散布，报告冲突，不按图像相似度择优。若档案缺配对设置，不能估计单因素效应。
