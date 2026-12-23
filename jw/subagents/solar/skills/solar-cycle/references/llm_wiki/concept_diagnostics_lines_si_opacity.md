---
id: kb_concept_diagnostics_lines_si_opacity_001
type: concept
title: Si IV 共振双线：线心凹陷与强度比能证明自吸收吗
source_type: literature
source_ref: "diagnostics310 doi:10.3847/1538-4357/aaf46e Kerr et al., §§2–3, Figs. 4–7; diagnostics323 https://iris.lmsal.com/itn26/itn26.pdf Release 1.0, §§3.1, 5.1–5.2, 6.4; diagnostics316 doi:10.1007/s11207-018-1364-8 Wülser et al., §6, Figs. 17–19"
confidence: medium
status: canonical
valid_range: IRIS 耀斑 Si IV 1393.75 和 1402.77 Å；不把一维模拟阈值推广为通则
related_ids: ["kb_data_source_diagnostics_lines_iris_series_001", "kb_mechanism_diagnostics_lines_ion_memory_001", "kb_concept_diagnostics_lines_width_budget_001", "kb_concept_diagnostics_lines_wings_001", "kb_mechanism_diagnostics_dem_kappa_001", "kb_concept_instruments_si_ratio_001"]
---

把 Si IV 短波线积分强度除以长波线积分强度。简单光学薄、碰撞激发近似给出接近二的参考值，比较时须使用同一空间位置、曝光和对应速度窗。单点峰值比、全线积分比和逐速度强度比不是同一统计量。若强线饱和，或只截去强线的一侧，积分比也会降低。

Kerr 等在耀斑大气模型中比较光薄合成与包含非局域热动平衡和时变电离的辐射转移计算。后一组某些时刻出现宽翼、多峰、中心自吸收和不对称，强度比可偏向二的任一侧。原因是两线的光深及源函数取样不同，线心和线翼还可能由不同高度主导。由此不能把低于二简单换算成唯一柱密度，也不能凭接近二排除局部光厚。

先排查背景、混线、饱和和远紫外相对响应，特别避免把跨年响应变化当成耀斑演化。用相同仪器采样比较双向光薄流叠加与分层转移模型能否同时再现两线的凹陷位置、深度差和随时间的偏移。只有单条双峰谱时，两种解释都应保留，峰间距不直接给出双向喷流速度。对两线共同缺失的速度段，不以插值恢复吸收深度。
