---
id: kb_data_source_atmosphere_spiculepair_001
type: data_source
title: 2014 南极日缘联合序列：用不同波段追踪淡出之后
source_type: dataset_doc
source_ref: "doi:10.1088/2041-8205/792/1/L15 （摘要；arXiv:1407.6360v1 §2 Observations and Analysis 观测设置）; https://sdc.uio.no/search/form Archive Search v2.0; https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3 Level 2；HDU 表、auxiliary metadata、missing exposures; https://sdac.virtualsolar.org/cgi/show_details?instrument=AIA VSO Instrument Details AIA"
confidence: medium
status: canonical
valid_range: 2014-02-21 南极静日个例；非冕洞统计
related_ids: ["kb_concept_atmosphere_jetclass_001", "kb_data_source_atmosphere_irisl2_001", "kb_experiment_paradigm_atmosphere_resolution_001", "kb_concept_diagnostics_lines_width_budget_001"]
---

从 Pereira 等 arXiv:1407.6360v1 §2 复查南极静日的 91 分钟序列。原文列出 IRIS 279.6、140.0 nm 狭缝像约 19 s，Hinode/SOT 宽带 Ca II H 约 4.8 s，AIA 30.4 nm 约 12 s。以日期、南极视场和重叠时段在 SDC 与 AIA 目录交叉选取，不把该组节奏当成仪器默认值。

SDC 检索中 SOT/BFI 是 L0、IRIS/SJI 是 L2。登记原文件、曝光秒、响应及校正流程；保留各通道原强度单位，比较形态时按本通道背景归一，不跨滤镜相加 DN。采用日缘轮廓与重叠结构复核配准，剔除漂移和缺帧。

从 Ca 样本出发找后续 Mg 或较热波段的同一轨迹，也保留没有后续检测者。文章报告一些在 Ca 中不明显的演化；未分辨的相邻喷流和不同温度响应使「持续可见」不等同同一批物质被加热。
