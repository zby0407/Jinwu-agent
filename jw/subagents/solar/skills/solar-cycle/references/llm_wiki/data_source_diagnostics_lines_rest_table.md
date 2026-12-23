---
id: kb_data_source_diagnostics_lines_rest_table_001
type: data_source
title: 从 NIST ASD 选静止波长：实测值、Ritz 值与介质约定
source_type: dataset_doc
source_ref: "diagnostics322 https://physics.nist.gov/PhysRefData/ASD/Html/lineshelp.html Choice of wavelength type, Explanation of the Lines Tables: Observed Wavelength, Ritz Wavelength, and Obs.-Ritz Wavelength, Uncertainties of Observed and Ritz Wavelengths; diagnostics303 doi:10.1051/0004-6361/201117234 Dadashi et al., §§2–4, Figs. 5–6, 10; diagnostics319 doi:10.1086/307672 Peter & Judge, §§2–3, 6.1–6.3, Fig. 6"
confidence: medium
status: canonical
valid_range: ASD Lines 的线位与误差字段；不替代太阳光谱仪的在轨标定
related_ids: ["kb_concept_diagnostics_lines_doppler_anchor_001", "kb_data_source_diagnostics_lines_iris_series_001", "kb_data_source_diagnostics_lines_eis_cube_001", "kb_data_source_diagnostics_dem_atom_001"]
---

查询原子光谱数据库时，先指定元素和电离级，再以覆盖整段线翼的波长范围找候选跃迁。保存查询日期、数据库版本、离子、上下能级、参考文献、波长单位、介质选项、数值及不确定度。NIST ASD 的默认波长显示在 200 nm 以下用真空，200 至 2000 nm 用标准空气，超过此段又用真空。不要把导出的纳米值直接和以埃为单位的真空光谱轴相减。

Observed 是数据库收录的观测波长，Ritz 由上下能级差推算，两者都不是本次太阳观测拟合出的线心。真空紫外中 Ritz 值常更精确，仍要核对能级质量与给定误差。缺误差栏不等于误差为零；开启“所有可能电偶极跃迁”后，带 R 的未评定推算值尤其不能冒充实测定标线。

同一目标用两套可接受线位重算速度，保留相同介质和单位。若差值与所称弱流同量级，先标记零点受限。还需检查邻线能否在仪器分辨率下分开，以及日边外测得的相对间隔是否一致。数据库中位置接近只是候选识别，不能独自证明混线强度，更不能修正仪器热漂移。若共用能级，比较相对间隔时还要区分相对精度和绝对精度。
