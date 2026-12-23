---
id: kb_experiment_paradigm_interior_boundary_001
type: experiment_paradigm
title: "跨仪器检验本影边界：避免用同一场值定义并验证轮廓"
source_type: literature
source_ref: "interior053 arXiv:1801.08983v1 摘要、图1及样本选择 doi:10.1051/0004-6361/201732528; interior054 arXiv:1810.09358v2 摘要及临边校正段 doi:10.1051/0004-6361/201833441; interior090 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1 / 1.5 / 2 / 2.1; interior096 http://jsoc.stanford.edu/HMI/Continuum.html Algorithm；Limb Darkening removed"
confidence: medium
status: canonical
valid_range: "有重叠 Hinode/SP 与 HMI 稳定黑子观测；分阶段迁移检验"
related_ids: ["kb_concept_interior_jurcak_001", "kb_concept_interior_wilson_001", "kb_data_source_interior_ic_001"]
---

先按强度与形态独立标记稳定段；不看磁场，在各自静日标度画半强度轮廓。按 SP 逐缝时间配准 HMI，保留形成高度视差修正前后版本。将较高分辨率数据降至共同空间响应，明确是在谱图还是反演后降采样。

训练集按整颗黑子估计共同常数、仪器分组常数和依赖面积的模型。整斑留出，比较沿轮廓的平均垂直场残差、散布和等磁场线至强度边界距离；以总场等值线作对照。按黑子而非轮廓像素重抽。

若共同常数在留出仪器持续偏移，但仪器内斜率近零，只支持限定产品内不变。另在形成与衰减段检验，不因失败就把该段重新标成稳定；缺真正的同斑重叠就不做跨仪器零点归因。
