---
id: kb_data_source_diagnostics_dem_multiplet_001
type: data_source
title: 复算 Fe XIII 203.82/202.04：把一个混合峰当一条跃迁会差多少
source_type: dataset_doc
source_ref: "diagnostics241 https://db.chiantidatabase.org/fe/fe_13.html fe_13_table8.html 202.0440、fe_13_table9.html 203.7950/203.8260，R 列 10⁶、10¹⁰ cm⁻³; diagnostics205 https://www.chiantidatabase.org/cug.pdf v1.0 2024-06-02 §§3.1.1、7.16.2、7.17; diagnostics224 doi:10.1051/0004-6361/200913883 Tripathi 等 Fe XIII 203.82 与 Fe XII 195.12 拟合段"
confidence: medium
status: canonical
valid_range: CHIANTI Fe XIII v11.0.1 亮线表特定列；三跃迁子集检算，不是 EIS 实测密度
related_ids: ["kb_concept_diagnostics_dem_iron_001", "kb_data_source_diagnostics_dem_eis_001", "kb_mechanism_diagnostics_dem_ratio_001", "kb_data_source_diagnostics_dem_atom_001"]
---

由 Fe XIII 离子页打开表 8 和表 9。它们是同一离子在 log₁₀(T/K)=6.25 的归一化计算值。按波长和下、上能级编号同时匹配 202.0440 Å（1、20）、203.7950 Å（3、24）与 203.8260 Å（3、25）。不要误取邻近带星号的 202.0410 Å；星号表示只用理论能级，波长可靠性不同。

在 n_e=10¹⁰ cm⁻³ 一列，三行的 R 按上序为 0.377、0.360、1.00。若分子取后两行之和，子集比值约 3.61；只选 203.8260 则约 2.65，比前者低约 26%。换到 10⁶ cm⁻³ 列，同样两行求和除以第一行得到 (0.00655+0.0160)/1≈0.0226。只在同一密度列内做比，不能把跨列归一化强度直接解释为绝对增亮。

这能查出选线口径错误，却不是密度查算曲线。表有亮线筛选，真实窗口还会叠入 Fe XII 203.72 等成分。须在目标温密网格重算所需全部跃迁、卷积线展宽再按实际窗口拟合。26% 是这个例子的比值偏差，不是密度偏差。
