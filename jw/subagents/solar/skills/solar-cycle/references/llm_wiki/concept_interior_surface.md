---
id: kb_concept_interior_surface_001
type: concept
title: "日震反演中近表层频差的表面项会吸收什么？"
source_type: literature
source_ref: "interior004 arXiv:1408.0986v1 摘要、图1 doi:10.1051/0004-6361/201424325; interior002 arXiv:astro-ph/9905107v1 §2.1–2.2，式1及 SOLA 权衡项 doi:10.1046/j.1365-8711.1999.02785.x; interior013 arXiv:1807.01504v1 摘要 doi:10.1093/mnrasl/sly124"
confidence: medium
status: canonical
valid_range: "类太阳低球谐度模及模型频差；与太阳随时间变化的实测移频分开"
related_ids: ["kb_concept_interior_ratios_001", "kb_experiment_paradigm_interior_cycle_shifts_001", "kb_experiment_paradigm_interior_window_001"]
---

结构模型近表层处理不完善，会产生随频率系统变化的残差。Ball 与 Gizon 比较的校正用 ν³/I，或加入 ν⁻¹/I，I 为该模型约定的模惯量。先声明频率标度、惯量归一化和校正加在哪一侧。其图1比较 Model S 与低 ℓ BiSON，不能直接指定高 ℓ 数据的最佳形式。

前向拟合可同时调整模型与表层系数；结构反演则可让加权和对选定的表层函数近似不敏感。两步若重复消除同一分量，可能把有用信号也投掉。

在留出频段比较无校正、立方、双项残差及内部参数漂移。研究活动周时，浅层变化可能就是信号；若校正后移频消失，只说明落在所选函数空间内。
