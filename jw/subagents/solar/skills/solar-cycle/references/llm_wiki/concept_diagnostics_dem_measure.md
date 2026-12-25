---
id: kb_concept_diagnostics_dem_measure_001
type: concept
title: DEM 是每开尔文、每 dex，还是温箱里的发射量
source_type: literature
source_ref: "diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要; diagnostics212 doi:10.1007/s41116-018-0015-3 Del Zanna & Mason，柱 DEM 式(88)–(89)及亚稳态线比段; diagnostics201 doi:10.1017/CBO9780511585968 Phillips、Feldman、Landi ch.5 pp.119–163 章摘要，DOI 后缀 .006"
confidence: medium
status: canonical
valid_range: 光薄日冕 EUV/X 射线，已声明电子密度权重；柱量和体积量分开
related_ids: ["kb_concept_diagnostics_dem_kernel_001", "kb_data_source_diagnostics_dem_goes_001", "kb_concept_diagnostics_dem_filling_001", "kb_mechanism_diagnostics_image_thermal_001"]
---

把视线按温度分箱。采用 Cheung 等的电子平方约定，某箱的柱发射量 EM 是该温区内 n_e² 沿视线的积分，单位 cm⁻⁵；再对投影面积积分才得体积发射量 cm⁻³。DEM_T = dEM/dT 的单位为 cm⁻⁵ K⁻¹，若横轴 x = log₁₀(T/K)，则 DEM_x = ln(10) T DEM_T。两者曲线峰位可以不同，不能仅换横轴标签。

核查数组到底是密度还是箱积分。常数 DEM_x 跨两个等宽箱，细分后每箱 EM 减半而总 EM 不变；若总量随格数翻倍，先排查漏乘步长。反演已返回每箱 EM 时再乘 Δx 则重复积分。

Del Zanna 与 Mason 式(88)–(89)用 n_e n_H 而非 n_e²。转换须核元素组成、电离态，以及响应核是否已吸收 n_H/n_e。没有唯一密度–温度关系时，一维分箱仍可定义，但不足以单独预测强密度敏感线；要另给密度模型或联合分布。
