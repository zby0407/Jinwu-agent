---
id: kb_mechanism_diagnostics_image_thermal_001
type: mechanism
title: 用 EUV 预测热轫致辐射，再解释微波残差
source_type: literature
source_ref: "diagnostics009 doi:10.3389/fspas.2020.00057 Nindos 摘要、§§1–2; diagnostics022 doi:10.1088/0004-637X/808/1/29 Schonfeld 等 摘要、式(2)及谐层算例; diagnostics101 doi:10.1007/1-4020-2814-8 精装首版目录 ch.4 pp.71–86；ch.5 §§3–6；ch.6 §§2–4"
confidence: medium
status: canonical
valid_range: 非爆发日冕、可估光深和元素丰度的共视场；非 F10.7 长期代理订正
related_ids: ["kb_mechanism_diagnostics_image_gyro_001", "kb_concept_diagnostics_image_beam_001", "kb_concept_f107_flux_001", "kb_concept_diagnostics_dem_measure_001", "kb_concept_diagnostics_dem_kernel_001"]
---

在非爆发区，热电子与离子的自由–自由辐射可形成大片微波背景，强磁场区还可能有热回旋共振。给定同一天区的 EUV 微分发射量，按温度格计算自由–自由发射与吸收，显式给出离子组成、丰度、前景和下边界；若不透明，需沿视线做转移，不能把各层亮温直接相加。将预测图折到射电观测的空间传递函数，扣除一致定义的背景后再比。

Schonfeld 等在一次 VLA 2.8 GHz 全日面与 AIA 对比中，把 F10.7 **可变部分**的 8.1±0.5% 归于回旋共振，并指出射电临边光深问题。这个比例不是全通量份额，也不是跨周期常数。由铁线反推的发射量随采用的铁丰度而变，故两种发射并非无条件独立的温标。

分别检查盘心弱场、黑子与临边残差。仅临边偏差先检查遮挡；在丰度扰动后仍与偏振谐层重合的剩余才加强回旋解释。Gary 与 Keller 第 4–6 章是分支阅读索引。
