---
id: kb_experiment_paradigm_diagnostics_lines_sulfur_test_001
type: experiment_paradigm
title: 硫线变弱还是成分改变：跨日期复核 Si/S 丰度偏置
source_type: literature
source_ref: "diagnostics312 doi:10.1088/2041-8205/727/1/L13 Brooks & Warren, §2, Figs. 1–2; diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna et al., §§2.2–2.4, 4.7–4.9, 5, Appendix Fig. 17; diagnostics321 doi:10.5281/zenodo.10462448 Zenodo v1, eis_calibration.tar: README, data_{active,quiet}_sfit_2023.save, fit_eis_ea_2023-05-04_smooth.sav, interpol_eis_ea.pro"
confidence: medium
status: canonical
valid_range: 建议性校准压力测试；限 Zenodo v1 EIS 图谱及同类补充观测，不能宣称独立盲检
related_ids: ["kb_data_source_diagnostics_lines_eis_calibration_001", "kb_data_source_diagnostics_lines_eis_cube_001", "kb_concept_diagnostics_lines_fip_scale_001", "kb_mechanism_diagnostics_lines_ponderomotive_001", "kb_concept_diagnostics_dem_calibration_001"]
---

Del Zanna 等发现，2021 年起 S X 264.23 Å 的信号异常减弱，邻近波长和其他硫线并未等幅变化。若只用这条硫线作分母，Si/S 偏置会被推高。以下设计用公开数据复核已知异常，不是对标定论文的独立验证。

1. 分别读取校准包的宁静区和活动区图谱，以观测日期为单位，用 2021 年前资料确定质量阈值、热状态匹配和混线约束，整批留出后期；曲线日期范围外单列。两类区域不互当成分真值。
2. 基线用 Si X 258.37 Å 归一后只预测 S X 264.23 Å。对照增加同离子 S X 259.49 Å，回到平均谱并用其他镍、铁线约束 Ni XV、Fe XII 的混合贡献；用邻近 Fe XIV 264.79 Å 查看是否普遍失敏。固定同一热结构处理，分别应用飞前与时变响应。
3. 报告各线预测与观测的对数比、由两条硫线得到的偏置差、未检出比例和按日期重抽的区间。若增强只跟随 264.23 Å，拒绝元素整体改变的解释；若另一线无法解混或只有上限，结论为无法区分。曲线本身已利用部分留出日期，真正外部检验还需未参与定标的新图谱。
