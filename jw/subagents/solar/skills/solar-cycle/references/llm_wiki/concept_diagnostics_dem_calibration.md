---
id: kb_concept_diagnostics_dem_calibration_001
type: concept
title: 交叉定标中的循环验证：EIS 与 AIA 193 Å
source_type: literature
source_ref: "diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna 等 摘要，2007–2022 观测; diagnostics218 doi:10.1007/s11207-013-0452-z Boerner 等 在线年；摘要、§2 式(3) EVE V2; diagnostics206 https://www.chiantidatabase.org/doc/ratios.html BRANCHING_RATIOS 说明与例、CHIANTI_NE; diagnostics239 doi:10.1088/0004-637X/728/1/30 Testa 等 摘要及 EM loci 交点讨论"
confidence: medium
status: canonical
valid_range: Del Zanna 等 2025 EIS 在轨定标所用 2007–2022 观测；不自动外推后续时期
related_ids: ["kb_data_source_diagnostics_dem_aia_001", "kb_data_source_diagnostics_dem_eis_001", "kb_experiment_paradigm_diagnostics_dem_joint_001", "kb_data_source_diagnostics_lines_eis_calibration_001", "kb_experiment_paradigm_diagnostics_lines_sulfur_test_001", "kb_concept_instruments_eis_scale_001"]
---

观测计数由真实辐亮度和仪器有效面积共同决定。相对响应改变可伪造线比，绝对尺度整体偏移则能改变 EM 而未明显改变温度峰。Testa 等一组非耀斑活动区 EIS 与 XRT 的 EM 分布宽度、峰温相近，绝对值却有约两倍差异；这一差异本身没有确定是哪台仪器出错。

Del Zanna 等的新 EIS 定标使用 CHIANTI 10、离日面宁静区发射量分析和选定线比约束相对有效面积；2010 年起用 AIA 193 Å 一致性锚定绝对值。拿同一投影和日期的 193 Å 再验证，只能称闭合检查，不是独立确认 DEM。

为每套响应列出拟合使用的日期、谱线、原子库和外部锚点。用未参与调整的分支比查相对曲线，再用独立谱段或不同日期检查绝对量和漂移。若差异只随有效面积版本跳变，先归为定标敏感，不写成密度演化。
