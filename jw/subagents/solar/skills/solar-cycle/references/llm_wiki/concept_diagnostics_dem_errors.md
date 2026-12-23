---
id: kb_concept_diagnostics_dem_errors_001
type: concept
title: Fe XIII 密度误差预算：光子、共享分母与原子速率
source_type: literature
source_ref: "diagnostics225 doi:10.3847/1538-4357/aadfdd Yu 等 摘要，pragmatic 与 full Bayesian; diagnostics223 doi:10.1051/0004-6361:200810143 Young 等 A&A 495，在线2008；摘要、§§5.1–2、Fig.23 讨论; diagnostics206 https://www.chiantidatabase.org/doc/ratios.html BRANCHING_RATIOS 说明与例、CHIANTI_NE"
confidence: medium
status: canonical
valid_range: 同一组光薄 Fe XIII 线；统计精度和绝对准确度分别报告
related_ids: ["kb_concept_diagnostics_dem_iron_001", "kb_concept_diagnostics_dem_calibration_001", "kb_experiment_paradigm_diagnostics_dem_joint_001"]
---

相同曝光中的多个比值往往共用谱线。若 A/B 和 C/B 的分子噪声相互独立且与 B 独立，一阶传播仍给两者的对数协方差贡献 Var(ln B)。把这两条“独立”密度平均会低估误差。弱线接近零时应回到联合计数或原始谱的似然，不对负净强度取对数。

Yu 等在 Fe XIII 分析中对碰撞强度与辐射衰变率建模；不让观测反向更新原子数据的方案中，推断密度不确定度较只含统计项时通常增大约五倍。允许反馈的方案可收窄区间，也暴露原子或观测的不一致。五倍不是每条线的乘法订正。

建议每次抽一套共享速率、一个相关标定曲线，再按像素抽计数和拟合误差，重复生成理论比与密度。另列只含计数、加入标定、加入原子项三组区间。若增加像素只缩窄第一组，不称绝对精度同步提高。
