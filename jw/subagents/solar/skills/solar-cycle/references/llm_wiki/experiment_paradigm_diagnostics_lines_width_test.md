---
id: kb_experiment_paradigm_diagnostics_lines_width_test_001
type: experiment_paradigm
title: 非热速度是否沿磁场更大：把角度效应与温度扣除分开检验
source_type: literature
source_ref: "diagnostics308 doi:10.1088/0004-637X/763/2/106 Hahn & Savin, §§2.2–2.4 eqs. (1)–(3), §§3.2–3.3, 4; diagnostics309 doi:10.3847/1538-4357/acdfd2 Hahn et al., §§2–5, Fig. 3; diagnostics302 https://phys.libretexts.org/Bookshelves/Astronomy__Cosmology/Stellar_Atmospheres_(Tatum)/10%3A_Line_Profiles/10.03%3A_Microturbulence Tatum, ch. 10 §10.3, Microturbulence, eqs. (10.3.1)–(10.3.2)"
confidence: medium
status: canonical
valid_range: 建议性投影实验；EIS 冕洞与活动区环分层，磁力线方向来自独立模型
related_ids: ["kb_concept_diagnostics_lines_width_budget_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_diagnostics_lines_wings_001", "kb_data_source_diagnostics_lines_eis_cube_001"]
---

冕洞研究用势场外推估计视线夹角，活动区研究则以磁图和环形态约束场线。Hahn 等在五条活动区环上看到沿场非热速度略大的趋势，但未经热宽扣除的有效速度关联更弱。两类目标不能合并成普适的波动方向。

1. 以活动区内多条可追踪环为主样本，冕洞另作独立检验。按磁结构和观测日期成组留出，避免同一环相邻像元跨集。用训练组冻结谱线、配准、亮度分层与排混线规则，保留未分辨宽度。
2. 基线为同一离子在相似温度、亮度和缝段下宽度与角度无关。候选模型让沿场及垂场的有效速度平方分别按夹角的余弦平方、正弦平方投影相加。先拟合扣除仪器项的宽度，再换离子温度先验检验非热项；扰动场线和配准，并在相同亮度层内打乱角度作对照。
3. 比较留出组谱宽预测误差、两方向速度平方差和按整环重抽的区间。若角度覆盖过窄、预测不优于基线、打乱后仍有同等改进，或方向差随温度假设反号，则停止作方向归因。稳健的有效宽度各向异性也可能来自离子温度各向异性，并不唯一指向某种波。
