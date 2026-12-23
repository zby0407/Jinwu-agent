---
id: kb_experiment_paradigm_diagnostics_drift_profile_test_001
type: experiment_paradigm
title: 相同漂移率能否解释 III 类暴两侧的半高时刻
source_type: literature
source_ref: "diagnostics105 doi:10.1051/0004-6361/201732298 §§2.1–2.2、4.2、5.1、5.4，表2、图11; diagnostics115 doi:10.1051/0004-6361/202348175 §§2、3.2、4，附录A、图4; diagnostics118 doi:10.3847/1538-4365/aeac28 作者稿 v1 §§2.2–2.4、3.5，图4、表3（II 编号2、6；III 编号162）; diagnostics123 doi:10.5281/zenodo.20157853 v0.0.1 Description、ZIP 的 type_2/npy、type_3/npy 文件名及 2024-07-24 0745–0802 II 类数组"
confidence: medium
status: canonical
valid_range: LV614 v0.0.1 的 III 类候选；仅检验秒级可分辨轮廓，以下为拟议方案
related_ids: ["kb_concept_diagnostics_drift_speed_001", "kb_concept_diagnostics_drift_profiles_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_data_source_diagnostics_drift_lv614_001"]
---

问题是上升侧是否真的比下降侧扫频更快，还是同一条脊线配上固定宽度已足够。以归档 type_3/npy 下 290 个文件为候选，不把文件数当独立暴数。按时窗合并重叠片段，同一观测日不拆组；2022–2024 年开发，2025 年留出。只用开发组确定去背景、窄带干扰掩码、可分辨脉宽和单峰标准。裁掉一侧、无可用本底或时间采样不足者单列。

在共同覆盖的窄频段，逐频道测净峰两侧半高时刻。基线拟合两条截距不同、斜率相同的时间对频率直线；备择允许斜率不同。每个事件轮流遮住连续一段频道，用其余频道拟合，在被遮段比较到时绝对误差。遮段只为事件内评分，不能把同一事件的频点当训练与验证两批独立样本。

报告留出日覆盖率、每事件误差改善中位数及按日重抽区间。对负漂事件，上升侧若更快，时间对频率斜率的绝对值应更小。若误差改善区间含零、方向不符，或降采样后仅剩不可分辨事件，不支持稳健的速度排序。即使分斜率模型胜出，也只表明轮廓宽度随频率改变，不能排除散射或直接量出电子能谱。
