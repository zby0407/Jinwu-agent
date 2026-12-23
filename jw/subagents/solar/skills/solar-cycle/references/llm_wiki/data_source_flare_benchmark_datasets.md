---
id: kb_data_source_flare_benchmark_datasets_001
type: data_source
title: 现代太阳耀斑预测公开基准数据集谱系与可比边界
source_type: literature
source_ref: "Angryk et al. 2020 10.1038/s41597-020-0548-x Data Records、Flare integration、Partitioning；Harvard Dataverse 10.7910/DVN/EBCFKM v1.2；Ahmadzadeh et al. 2021 10.3847/1538-4365/abec88 §§2,6；ScienceDB 10.57760/sciencedb.019mg；arXiv:2608.19195v3；SuryaBench arXiv:2508.14107"
confidence: high
status: canonical
valid_range: 2010–2025年SDO时代太阳耀斑机器学习与多模态深度学习基准比较；跨数据集分数不可直接横向排名
related_ids: [kb_data_source_jw_fd_v2_001, kb_data_source_hmi_sharp_001, kb_data_source_goes_flare_catalog_001, kb_concept_flare_forecasting_sota_landscape_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

比较 SWAN-SF 与 JW-FD 的耀斑预测性能，先对齐事件和观测窗，再考虑模型。两者共享 SDO/HMI 与 GOES 观测背景，不能当成两次完全独立的仪器验证。

## SWAN-SF：先查版本，再切窗

- Angryk 等（2020）描述 4,098 条 HARP 多变量序列，12 min 间隔，除时间外 51 参数。摘要截至 2018 年 12 月，Data Records 则写到 2018-08-31；不能把两者自动调和。Harvard Dataverse Version 1.2 列出 SWAN、addenda 和 partition1…5_instances；逐包核起止、有效 HARPNUM、数据字典和校验值，原发布不能代表第 25 周扩展。
- 原文清洗把缺时刻补为空而非无活动。审查缺测及质量列，区号非一对一，事件可经 NOAA 编号或峰时包围盒关联，贴近峰时记录。事件及事后归属列不能当特征。检查跨段重复区、重叠观测和同一爆发，不假定已有五段就无泄漏。
- Ahmadzadeh 等（2021）的 4,075 区是该研究口径，不等于上面的序列数。12 h 观测、1 h 步长、随后 24 h 最强等级，N 包括 A；按研究所需重编码。只在训练集平衡类别。

## 替换数据集会改问题

JW-FD_V2 的 ScienceDB 包是 3,083 区的视向磁图 ±800 G 档，按同区 Begin 设标签。峰值和起时可能分处窗口两侧。逐事件匹配区号和起峰时刻，单列重标差异及 GOES 旧业务缩放影响；莫把标签变化算成模型提升。若改用 SuryaBench 等全日面多通道基准，空间分母及模态也变。建议在同一时段、同一标签和同一可用视场逐层加入磁参数、图像和历史，以未来留段的精确率、漏报及概率技能区分新增信息与选择效应。
