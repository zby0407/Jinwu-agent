---
id: kb_data_source_methods_hinode_001
type: data_source
title: "Hinode/SOT-SP 的逐积分谱和反演图怎样成对使用"
source_type: dataset_doc
source_ref: "methods314 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Brief description, Level 1、1.5、2、2.1; methods155 arXiv:1508.05455v1 摘要; methods145 arXiv:1410.5953v1 摘要"
confidence: medium
status: canonical
valid_range: "HAO/CSAC SP 数据产品 Level 1 至 2.1；不等同 HMI 同名层级"
related_ids: ["kb_concept_methods_weak_field_001", "kb_experiment_paradigm_methods_nlfff_001", "kb_experiment_paradigm_methods_quiet_sun_001", "kb_data_source_interior_sp_001", "kb_data_source_instruments_sot_levels_001"]
---

Level 1 为校准后的逐积分 FITS，包含光谱、狭缝空间采样和四个 Stokes 参数，按观测操作的 UT 起始时刻分目录。遥测损失严重的积分会被跳过，文件序号连续与否不能替代位置和时间核验。Level 1.5 是快速分析，不是更高精度真值。

Level 2 是从 Level 1 做 Milne–Eddington（ME）反演的参数图及辅助量，2.1 涉及磁场消歧。比对时保留操作标识、积分时刻、扫描序、视场、波长与强度归一方式、场强单位、方位参照和无效像元。不要跨缺列插值后再算小尺度电流。

可用同一观测的 Level 1 重拟合并比较 Level 2 参数，研究处理差异；不能把两者当独立磁测验证。若目标是检验模型，以未用的谱线或空间块做正演残差，并保留原谱的噪声与筛选条件。
