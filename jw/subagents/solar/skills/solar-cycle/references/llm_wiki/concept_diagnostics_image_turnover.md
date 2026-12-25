---
id: kb_concept_diagnostics_image_turnover_001
type: concept
title: 微波谱峰越过接收带后还能测什么
source_type: literature
source_ref: "diagnostics013 doi:10.3847/1538-4357/aad0ef Gary 等 摘要、Fig.1–2 所述频窗处理; diagnostics020 doi:10.3847/1538-4357/ad46ff Wu 等 摘要 SOL2023-05-09; diagnostics019 doi:10.3847/1538-4357/ac0fdb Shaik 等 摘要"
confidence: medium
status: canonical
valid_range: 耀斑微波多频成像；逐时段判别峰覆盖，不把双点谱当定峰
related_ids: ["kb_data_source_diagnostics_image_eovsa_001", "kb_mechanism_diagnostics_image_low_001", "kb_concept_diagnostics_image_gs_001"]
---

对每个时间窗同时取共同波束固定孔径谱和宽孔径总谱。记录有效中心频率、带宽、相关增益误差、饱和与背景；在同一单位下分别拟合单调谱和允许两侧不同斜率的平滑折谱，模型先按频窗积分。只有转折两侧都有足够独立信道且两侧斜率符号稳定，才给峰频与区间。

若谱到上边界仍升，在单峰假设下记录峰频下限；若最亮点紧挨坏窗，保留峰落入缺口等解。边界值堆积不能解释为电子加速饱和。Wu 等的 2023-05-09 多峰事件在其覆盖下推得转折持续高于 15 GHz，且不同峰的亮源移动可由顺次出现的新环解释。它说明有限频段未必有长的光薄段，不提供所有耀斑的分段阈值。

跟踪同一环与逐时选最亮位置应分别给出结果。若只有后者的峰漂移显著，先报告源成分更换，不能直接解释为原环场强演化。
