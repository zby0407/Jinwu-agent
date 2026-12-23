---
id: kb_concept_diagnostics_lines_doppler_anchor_001
type: concept
title: 日冕多普勒零点：宁静区、日边外和静止波长为何能给出相反符号
source_type: literature
source_ref: "diagnostics319 doi:10.1086/307672 Peter & Judge, §§2–3, 6.1–6.3, Fig. 6; diagnostics303 doi:10.1051/0004-6361/201117234 Dadashi et al., §§2–4, Figs. 5–6, 10; diagnostics304 doi:10.1007/s11207-010-9603-7 Kamio et al., §§2–4, Appendix A; diagnostics322 https://physics.nist.gov/PhysRefData/ASD/Html/lineshelp.html Choice of wavelength type, Explanation of the Lines Tables: Observed Wavelength, Ritz Wavelength, and Obs.-Ritz Wavelength, Uncertainties of Observed and Ritz Wavelengths"
confidence: medium
status: canonical
valid_range: 非相对论紫外发射线；仅在参考速度有独立约束时报告绝对视向速度
related_ids: ["kb_data_source_diagnostics_lines_rest_table_001", "kb_data_source_diagnostics_lines_eis_cube_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_diagnostics_lines_wings_001"]
---

同一条线在日面中心到底是红移还是蓝移，先问波长零点从哪里来。低速时，视向速度约为光速乘以波长偏移与静止波长之比；取背离观测者为正。谱线质心是光谱量。把它解释成发光物质的视向速度，需排除混线和吸收；再解释成沿磁场流动，还要约束磁场倾角。近切向观察不能靠除以极小投影因子恢复真实流速。

Peter 与 Judge 分析 SOHO 滚转期间的 SUMER 光谱，利用中心到边缘的变化讨论过渡区红移与 Ne VIII、Mg X 日面中心蓝移。日边外作零点要求光学薄且相反方向的运动在平均中抵消；一侧喷流占优会破坏这一条件。把宁静区均值直接扣成零，则连待测的平均流也扣掉了。

Dadashi 等用 SUMER 的 Mg X 为 EIS 的 Fe X 定参考速度，另测目标线相对 Fe X 的间隔。换同一离子的另一参考线结果相近，却不保证绝对值：换用较早的 Mg X 静止波长，多条日冕线会改判红移。应并报相对位移、共享零点误差和更换参照后的符号；若方向不稳，只保留相对速度梯度。增加像元数也不能消除整组共享的参照误差。
