---
id: kb_mechanism_diagnostics_dem_ratio_001
type: mechanism
title: 为什么同一离子的两条线有时测密度，有时只能查标定
source_type: literature
source_ref: "diagnostics202 doi:10.1017/CBO9780511552038 Stasińska ch.1 §1.2.1.2 Collisional excitation; diagnostics206 https://www.chiantidatabase.org/doc/ratios.html BRANCHING_RATIOS 说明与例、CHIANTI_NE; diagnostics212 doi:10.1007/s41116-018-0015-3 Del Zanna & Mason，柱 DEM 式(88)–(89)及亚稳态线比段; diagnostics223 doi:10.1051/0004-6361:200810143 Young 等 A&A 495，在线2008；摘要、§§5.1–2、Fig.23 讨论"
confidence: medium
status: canonical
valid_range: 光薄近稳态布居，碰撞与辐射过程已纳入；非任意同元素线对
related_ids: ["kb_concept_diagnostics_dem_iron_001", "kb_mechanism_diagnostics_dem_he_001", "kb_concept_diagnostics_dem_calibration_001", "kb_mechanism_diagnostics_image_low_001", "kb_concept_diagnostics_lines_inverse_fip_001"]
---

在简化二能级图像中，碰撞退激率随电子密度增大，辐射自发衰变率本身不随密度变，两者相当处定义临界密度。亚稳态寿命长，其布居及由它馈入的谱线可对密度敏感。实际离子有级联与多级耦合，必须计算线比曲线，不能把单个临界密度当测值。

若两线来自同一上能级，光薄条件下光子数比由分支率决定，能量强度比还含光子能量之比。这样的比值先用于查相对定标、混线或吸收。密度线对应在目标温区有足够大的 |d ln R/d ln n_e|，并核实随温度和辐射场的变化。

在候选温度网格计算 R(n_e)，把观测置信带投回所有可行分支。曲线进入平台时，小线比误差会被放大；只给单侧限制或无约束。若全域不相容，先查背景、分支比和原子数据，而非返回最近表格点。
