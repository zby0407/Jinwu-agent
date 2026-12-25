---
id: kb_experiment_paradigm_methods_dem_test_001
type: experiment_paradigm
title: "DEM 多温反演的可辨识性与合成恢复检验"
source_type: literature
source_ref: "methods151 arXiv:1201.2642v2 摘要、§1 Introduction；图4说明及 RK 行宽讨论（公开片段）; methods149 arXiv:1210.2302v1 摘要、§II 开头; methods125 arXiv:1307.8045v1 摘要"
confidence: medium
status: canonical
valid_range: "AIA 宽带与可用独立 EIS/XRT 数据；条件于响应和配准版本"
related_ids: ["kb_concept_methods_dem_001", "kb_experiment_paradigm_methods_euv_holdout_001", "kb_experiment_paradigm_diagnostics_dem_hot_001", "kb_experiment_paradigm_instruments_dem_test_001"]
---

Hannah 与 Kontar 的正则反演区分发射量误差和温度分辨。给定线性正演矩阵 K 和固定正则逆算子 R，图 4 所示 RK 的每一行刻画一个输出温箱如何混合输入温箱，可量主瓣半高全宽；行若多峰还要保留旁瓣。一个温度点纵向误差小，不代表两条近邻温度成分能被分开。

用单窄峰、宽峰和不同间隔的双峰生成计数，改变总发射量、背景和通道相关的标定误差。只用开发组定正则强度选择规则；盲测组更换生成网格与响应扰动，比较简单等温拟合和非负正则解。逐个注入窄峰，画重建响应的偏移、宽度及旁瓣。

报单峰误拆率、双峰误并率、积分发射量偏差及留出谱线预测。若换校准就分合，报不可分；若谱线和成像不同时同区，也不能把二者不符直接判为热模型失败。无独立谱时明确只有内部恢复试验。
