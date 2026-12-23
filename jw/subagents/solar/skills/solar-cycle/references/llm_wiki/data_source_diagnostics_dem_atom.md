---
id: kb_data_source_diagnostics_dem_atom_001
type: data_source
title: CHIANTI 11 的可重建计算记录与版本边界
source_type: dataset_doc
source_ref: "diagnostics204 https://www.chiantidatabase.org/chianti_database_history.html 11.0（2024-12）、11.0.1 和 11.0.2（2025-05）; diagnostics205 https://www.chiantidatabase.org/cug.pdf v1.0 2024-06-02 §§3.1.1、7.16.2、7.17; diagnostics222 doi:10.3847/1538-4357/ad6765 Dufresne 等 摘要，HRTS 算例"
confidence: medium
status: canonical
valid_range: 具体到 11.0–11.0.2 发布记录；非最新版本断言，也非望远镜观测
related_ids: ["kb_concept_diagnostics_dem_kernel_001", "kb_concept_diagnostics_dem_errors_001", "kb_mechanism_diagnostics_dem_nei_001", "kb_data_source_diagnostics_lines_rest_table_001", "kb_data_source_methods_atomic_001"]
---

原子库是生成理论谱的输入，不是已测太阳光谱或仪器温度响应。冻结数据库包及校验值、IDL 或 Python 接口版本、离子与能级标识、跃迁率和碰撞数据、离子平衡与丰度文件、电子分布、温度和密度或压力网格。v11 指南 §3.1.1 的 .elvlc 表区分观测与理论能量；§7.17 的 GOFNT 可分别指定等密、等压及丰度和电离分数文件。保存一组固定输入的布居、线强、连续谱与单位作回归样例。

官方历史列明 11.0 引入 C、N、O、Ne、Mg、Si、S 七元素的进阶电离平衡模型；发布时有实现限制，不能因目录写着 11 就假设任一接口都调用。11.0.1 涉及 He II 双光子标记及例程，11.0.2 仅更换供 ChiantiPy 使用的离子主表。小版本变化不等于全套铁离子速率更新。

Dufresne 等算例中若干过渡区强线受密度和电荷转移影响；不应把其改变量乘到 Fe XII 上。重跑时固定仪器核，只换一组原子输入，先比理论线强再比反演参数。
