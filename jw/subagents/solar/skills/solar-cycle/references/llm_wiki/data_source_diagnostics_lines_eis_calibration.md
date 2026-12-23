---
id: kb_data_source_diagnostics_lines_eis_calibration_001
type: data_source
title: EIS 在轨校准包：匹配两套平均谱的线计数与时变有效面积
source_type: dataset_doc
source_ref: "diagnostics321 doi:10.5281/zenodo.10462448 Zenodo v1, eis_calibration.tar: README, data_{active,quiet}_sfit_2023.save, fit_eis_ea_2023-05-04_smooth.sav, interpol_eis_ea.pro; diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna et al., §§2.2–2.4, 4.7–4.9, 5, Appendix Fig. 17"
confidence: medium
status: canonical
valid_range: Zenodo 10462448 v1；日期网格外只返回端点，平均谱未经波长定标
related_ids: ["kb_data_source_diagnostics_lines_eis_cube_001", "kb_concept_diagnostics_lines_fip_scale_001", "kb_experiment_paradigm_diagnostics_lines_sulfur_test_001", "kb_concept_diagnostics_dem_calibration_001"]
---

解开 Zenodo v1 的 eis_calibration.tar，区分活动区与宁静区。两份 IDL 文件中 RETURN_STR 的 TOTAL_COUNTS 分别为 79 × 386 和 87 × 384（观测条数 × 线数），单位 DN/s/角秒。短、长波平均谱各有 2048 个色散采样点。S X 264.233 Å 在两表的零起始列号分别为 279 和 277；应按 IONS 与 LIST_LAMBDA 配对，不能按列号拼接。若直接取宁静区表的第 279 列（从零计），得到的是 Fe XIV 264.787 Å。

每行保留 DATE_OBS、曝光、ERR_TOTAL_COUNTS 及混线标记；未检出或误差不可靠的弱线另列，不作零丰度。拟合结果不是逐像元原始数据，包中平均谱也未校正波长，不能从其线心直接测多年平均流。

把观测日期和波长交给 interpol_eis_ea.pro，配合随包平滑曲线。FIT_EA 的日期节点从 2007 年 4 月至 2022 年 4 月，越界会返回首末曲线，须另加标记。Del Zanna 等以多线关系约束相对响应，并与 AIA 比对绝对尺度；相邻波长也可能不同步退化。应用时比较飞前与时变响应下同一批线的残差，不能把末端弱信号放大后当成新结构。
