---
id: kb_experiment_paradigm_diagnostics_dem_hot_001
type: experiment_paradigm
title: 以硬 X 射线未检出检验 EUV 反演的高温尾
source_type: literature
source_ref: "diagnostics232 doi:10.1093/pasj/psu090 摘要，2012-11-02 FOXSI; diagnostics233 doi:10.3847/2041-8205/820/1/L14 摘要，2014-11-01 西临边; diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要"
confidence: medium
status: canonical
valid_range: 非耀斑活动区、共视时空窗且有硬 X 射线响应和有效曝光；检验方案
related_ids: ["kb_concept_diagnostics_dem_resolve_001", "kb_experiment_paradigm_diagnostics_dem_benchmark_001", "kb_data_source_diagnostics_dem_goes_001", "kb_mechanism_diagnostics_image_electrons_001", "kb_experiment_paradigm_instruments_dem_test_001", "kb_experiment_paradigm_methods_dem_test_001"]
---

FOXSI 2012-11-02 的研究发现 Hinode 拟合允许的高温成分与硬 X 射线不符，排除了该区约 8 MK 以上且体积发射量超过约 3×10⁴⁴ cm⁻³ 的成分。NuSTAR 2014-11-01 的西临边观测则突出短有效曝光的限制。两篇不是同一靶区的复测，上限不能直接套用。

1. 用 EUV 形态和独立安静判据选区，按整区划分调参集和检验集。固定温界，比较无额外热尾与加弱热尾两组 DEM；硬 X 射线数据留出，不用未检出调先验再声称验证。
2. 积分柱量到共同投影面积，合成光子谱并折过能量响应、有效面积、活时间与孔径，联立背景区计数。用泊松预测检查各能段观测值，按假设温度给单侧 EM 上限和覆盖率模拟。
3. 热尾预测显著过量才排除对应参数；两模型都低于灵敏度则未决。排查非热混入、错位和短时变化，不把零净计数写成没有热等离子体。
