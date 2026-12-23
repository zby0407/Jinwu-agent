---
id: kb_experiment_paradigm_instruments_eis_blend_001
type: experiment_paradigm
title: Fe XII 195 Å 红翼：另一个速度成分，还是同离子邻线？
source_type: literature
source_ref: "instruments127 doi:10.1007/s11207-019-1451-5 作者稿§§2.1–2.2、图1–2; instruments146（限摘要） doi:10.1088/0004-637X/715/2/1012 摘要，活动区外流; instruments142 doi:10.1093/pasj/59.sp3.S857 作者稿引言、摘要; instruments147（限摘要） doi:10.1088/0004-637X/766/2/127 摘要，2011-02-16 核心"
confidence: medium
status: canonical
valid_range: Hinode/EIS 狭缝全轮廓；需同时覆盖 195.119 与 195.179 Å 和独立诊断窗
related_ids: ["kb_concept_instruments_eis_drift_001", "kb_concept_instruments_eis_slit_001"]
---

配准可以用包含两线的强度和，测速却不能沿用这个简化。Pelouze 等 §2.1 比较过求和图与双线拟合图的配准；这并未证明单高斯能给无偏线心。另一类活动区研究中，双速度分量改善了拟合，但线宽和速度仍有关联。

建议固定波长校正与仪器线形，按完整扫描留出验证组。基线为主线加背景；先加入固定实验室间距、同一速度下的同离子邻线，振幅非负且不预设常数比。第三支在保留混线的前提下加入额外流动分量。用无额外流的合成谱贯穿噪声、像素采样与插补过程，量化伪检出。

报留出扫描的翼部残差、质心偏移及独立谱线能否按同一速度预测异常。只在更灵活模型中出现、跨线不能确认或随背景窗口漂移的分量，标为不可辨。反过来，核区确有多温多速度的个例，不能把所有翼都预先删作仪器噪声。
