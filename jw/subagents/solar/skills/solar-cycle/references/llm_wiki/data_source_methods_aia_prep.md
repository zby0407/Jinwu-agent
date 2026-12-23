---
id: kb_data_source_methods_aia_prep_001
type: data_source
title: "AIA Level 1.5 到底改了什么：指向、反卷积、退化与曝光"
source_type: dataset_doc
source_ref: "methods307 https://aiapy.readthedocs.io/en/stable/preparing_data.html stable, promotion / processing steps 1–6; methods308 https://aiapy.readthedocs.io/en/stable/api/aiapy.calibrate.correct_degradation.html stable API calibration_version=10; methods137 arXiv:1501.05000v1 摘要"
confidence: medium
status: canonical
valid_range: "aiapy stable 的推荐流程；实际使用须冻结包、指向和校准表"
related_ids: ["kb_data_source_methods_geometry_001", "kb_experiment_paradigm_methods_registration_001", "kb_experiment_paradigm_methods_euv_holdout_001"]
---

从 Level 1 到常说的 1.5 涉及更新指向、去滚转、缩放到每像素 0.6 角秒和日心居中。不是统一光度标度，也不担保波段间亚像素吻合。历史指向研究用 AIA 1700 Å、HMI 和金星凌日测过剩余偏移，不能把当年的数值作为今日每帧修正。

aiapy 列出的扩展顺序是指向更新、可选恢复被剔除亮点、可选原网格 PSF 反卷积、配准、退化校正、曝光归一。correct_degradation 页面默认 calibration_version=10，按时间因子相除；记录真实表和是否已在响应端补偿，避免重复校正。

对亮核同时留原始掩膜、饱和与坏点、曝光秒数和每步单位。用恒定区域检查曝光切换前后 DN/s 是否突跳，用孤立边缘检查反卷积振铃。叠加后更锐利不证明有新细丝。
