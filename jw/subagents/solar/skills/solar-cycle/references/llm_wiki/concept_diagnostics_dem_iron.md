---
id: kb_concept_diagnostics_dem_iron_001
type: concept
title: Fe XII 和 Fe XIII 密度不一致时，先检查哪四个比
source_type: literature
source_ref: "diagnostics223 doi:10.1051/0004-6361:200810143 Young 等 A&A 495，在线2008；摘要、§§5.1–2、Fig.23 讨论; diagnostics224 doi:10.1051/0004-6361/200913883 Tripathi 等 Fe XIII 203.82 与 Fe XII 195.12 拟合段; diagnostics236 doi:10.1051/0004-6361/201834625 摘要，强 Fe XII 线异常"
confidence: medium
status: canonical
valid_range: Hinode/EIS 活动区铁线，波长 Å；历史 CHIANTI 5.2 数值不可直接沿用
related_ids: ["kb_data_source_diagnostics_dem_eis_001", "kb_mechanism_diagnostics_dem_ratio_001", "kb_concept_diagnostics_dem_errors_001", "kb_data_source_diagnostics_dem_multiplet_001", "kb_concept_diagnostics_lines_width_budget_001"]
---

Young 等分析 2007-05-03 和 05-06 活动区，比较 Fe XII 186.88/195.12、196.64/195.12 与 Fe XIII 196.54/202.04、203.82/202.04。趋势相似但前者密度可偏高达约 0.5 dex。这是特定原子模型和视场的分歧，不能从所有 Fe XII 密度中减去常数。

先查谱窗：186.88 含多条 Fe XII 跃迁，另查 S XI 186.84；有同上能级伴线时才按相同单位的分支比扣除，否则给污染区间。195.12 的 Fe XII 195.18 自混线随密度变化；203.82 邻近 Fe XII 203.72，须将拟合分量与理论求和口径对齐。强线可能受光深影响。

同离子内先比两种分子，共分母误差不可独立计票。若只在 203.82/202.04 曲线变平处发散，先报密度下限；若换库、背景和配准后两组仍分离，再检验温度分层或不共体积。
