---
id: kb_experiment_paradigm_methods_emergence_001
type: experiment_paradigm
title: "磁通涌现盲重建：磁绳出现不等于储能恢复"
source_type: literature
source_ref: "methods107 arXiv:2001.03721v1 摘要、§I（GT 比较）; methods108 arXiv:1702.06808v1 摘要、§I Introduction and Main Result；结论 dt_sample（公开片段）; methods110 arXiv:1303.6773v1 摘要、§1 Thomson 定理"
confidence: medium
status: canonical
valid_range: "Toriumi 等模拟真值范式；适用于可裁切光球面的三维时间序列"
related_ids: ["kb_experiment_paradigm_methods_cadence_001", "kb_concept_methods_driver_001", "kb_concept_methods_energy_001", "kb_concept_interior_fluxbook_001"]
---

目标是区分缺失边界信息和求解器误差。母模拟保留整个涌现过程的磁场、速度和热力学量；只给重建者光球切片和初始大尺度场。按完整涌现事件分开发调和盲测；只有一例时，冻结早段配置再评晚段，明确不能估跨区泛化。

在共同域对比势场、仅磁图驱动、另给真速度与热力边界三组。先扣除初始化弛豫，逐高度报告矢量夹角分布、磁绳轴高、同边界自由能和体场散度；磁绳识别失败计入结果，不能只在两组都找得到轴时比较。

Toriumi 等以四种算法得到不同几何，指出底边非无力、背景大气和分辨率都是候选原因。若补齐速度后仍有偏差，逐项换背景与空间采样；若只有输入所在薄层拟合变好，不能称恢复了日冕电流，更不能说实测磁图提供了完整边界。
