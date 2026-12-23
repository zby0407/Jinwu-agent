---
id: kb_concept_diagnostics_lines_width_budget_001
type: concept
title: 非热展宽的扣除顺序：半高全宽、离子温度和未分辨运动
source_type: literature
source_ref: "diagnostics308 doi:10.1088/0004-637X/763/2/106 Hahn & Savin, §§2.2–2.4 eqs. (1)–(3), §§3.2–3.3, 4; diagnostics301 https://phys.libretexts.org/Bookshelves/Astronomy__Cosmology/The_Fundamentals_of_Stellar_Astrophysics_(Collins)/14%3A_Shape_of_Spectral_Lines/14.04%3A_Doppler_Broadening_of_Spectral_Lines Collins, ch. 14 §14.4a, Microscopic Doppler Broadening; diagnostics302 https://phys.libretexts.org/Bookshelves/Astronomy__Cosmology/Stellar_Atmospheres_(Tatum)/10%3A_Line_Profiles/10.03%3A_Microturbulence Tatum, ch. 10 §10.3, Microturbulence, eqs. (10.3.1)–(10.3.2); diagnostics309 doi:10.3847/1538-4357/acdfd2 Hahn et al., §§2–5, Fig. 3"
confidence: medium
status: canonical
valid_range: 近高斯、独立卷积的光薄谱线；非热速度采用指数降至峰值 1/e 的半宽约定
related_ids: ["kb_experiment_paradigm_diagnostics_lines_width_test_001", "kb_concept_diagnostics_lines_wings_001", "kb_data_source_diagnostics_lines_eis_cube_001", "kb_concept_diagnostics_lines_si_opacity_001", "kb_concept_diagnostics_dem_iron_001", "kb_data_source_atmosphere_spiculepair_001"]
---

把谱线和仪器的半高全宽（FWHM）分别记为 W 和 Wᵢ，均与线波长 λ 同单位。若仪器响应和热、非热速度分布均可近似为独立高斯，按 Hahn 与 Savin 的约定，非热速度平方为 ξ² = (c/λ)²(W²−Wᵢ²)/(4 ln 2) − 2k_BTᵢ/m。这里 c 为光速，k_B 为玻尔兹曼常数，m 为发射离子质量，Tᵢ 为其视向动温度。ξ 是非热高斯的 1/e 半宽，不是标准差，更不是半高全宽。

先按缝位置选仪器宽度并处理自混合，再传播拟合宽度、响应和温度误差。若平方差为负，保留原估计并核查校正，报告未分辨或有条件的上限。删掉负值再平均会把弱线结果推高。非高斯翼明显时应卷积完整响应拟合，不能继续套平方差。

热速度随离子质量而变。只有不同质量的线采样同一体积、共享动温度和未分辨运动，多离子比较才可拆开二者。电子形成温度替代离子动温度属于额外假设；选择性加热、波动或多股流都能改变线宽。若更换温度假设便消除剩余展宽，不能据此估算湍流耗散。
