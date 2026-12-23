---
id: kb_concept_interior_los_001
type: concept
title: "LOS 除以 μ 后为什么还会出现假磁通和假极性反转线"
source_type: literature
source_ref: "interior045 arXiv:1701.04836v1 摘要 doi:10.1007/s11207-017-1057-8; interior095 http://jsoc.stanford.edu/HMI/Magnetograms.html HMI Magnetograms; interior044 arXiv:1912.12990v1 摘要 doi:10.1051/0004-6361/201936924"
confidence: medium
status: canonical
valid_range: "光球视向磁通密度；μ 为日心角余弦，近临边不作无条件恢复"
related_ids: ["kb_concept_interior_fluxbook_001", "kb_experiment_paradigm_interior_los_test_001", "kb_data_source_hmi_sharp_001", "kb_experiment_paradigm_instruments_fmg_orbit_001"]
---

视线投影由 μBᵣ 和横向场沿视线的投影相加。把 B_LOS 除以 μ 同时放大后一项和噪声；在新浮出的水平环顶或黑子半影，误差甚至会改变极性反转线（PIL）的位置。磁场方向校正与像元面积去投影是两步，等面积图不要再除一次面积因子。

Leka 等用矢量场作参照：在分辨尺度上确由径向场主导的区域，简单校正表现可接受；有明显水平场时，其匹配 LOS 边界的势场方法更能恢复径向强度和中性线。势场先验并不意味着真实区无电流。

按盘位、横场比例与噪声分层给出适用范围。临边投影条件过差时标不可判；不能把极性翻转直接写成新磁通浮现。
