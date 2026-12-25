---
id: kb_experiment_paradigm_instruments_dem_test_001
type: experiment_paradigm
title: AIA 反演出的高温尾能否预言未参与的 EIS 谱线或 XRT 滤片？
source_type: literature
source_ref: "instruments119（限摘要） doi:10.1051/0004-6361/201117576 摘要，正则化反演; instruments129（限摘要） doi:10.1088/0004-637X/771/1/2 摘要，AIA 与 EIS 应用; instruments136（限摘要） doi:10.1088/0067-0049/203/2/26 摘要，多温情形; instruments116 doi:10.1007/s11207-013-0452-z 作者稿§2及§2.1、摘要; instruments122（限摘要） doi:10.3847/1538-4365/ad981f 作者稿 v2 摘要，2007–2022; instruments125（限摘要） doi:10.1007/s11207-013-0368-7 摘要，四种较厚滤片"
confidence: medium
status: canonical
valid_range: 光薄日冕、时空匹配的 AIA/EIS/XRT；不套用于光厚线
related_ids: ["kb_concept_instruments_response_001", "kb_concept_instruments_eis_scale_001", "kb_experiment_paradigm_instruments_xrt_ratio_001", "kb_experiment_paradigm_diagnostics_dem_hot_001", "kb_experiment_paradigm_methods_dem_test_001"]
---

微分发射量 DEM 把沿视线不同温度的发射贡献分开。有限个宽带给的是若干温度加权积分，拟合到计数误差内并不保证峰数可辨。正则化方法可同时讨论发射量误差和温度分辨率；多温模拟又显示噪声和温度展宽可能混淆。快速拟合法的低残差不消除这种歧义。

先在开发区固定温格、元素丰度、响应、背景和正则化规则。注入有、无弱高温尾的合成列，经同一套观测响应、相关标定扰动和噪声生成数据，标定可区分的温宽和误报率。将单宽峰作为基线，与允许热尾的重建比较；真实留出按完整活动区分，不能拆相邻像素。

仅用 AIA 拟合，再正演有热敏感性的未用 EIS 窗或 XRT 滤片，报观测空间的带符号残差、区间覆盖、弱线未检出比例和热尾积分区间。若 EIS 尺度用 AIA 锚定，误差需联动；若热尾随厚滤片版本或去掉单通道消失，降为不能分辨。即使稳健，也不唯一指定加热机制。
