---
id: kb_data_source_atmosphere_millimeter_001
type: data_source
title: ALMA Band 6 亮温脉冲：波前还是形成层移动
source_type: dataset_doc
source_ref: "https://almascience.nrao.edu/alma-data/science-verification/tutorial-alma-solar-science-verification-data Sunspot_Band6; doi:10.1098/rsta.2020.0185 （摘要）; doi:10.1051/0004-6361:20078161 （摘要）"
confidence: medium
status: canonical
valid_range: 太阳验证黑子样例用于处理练习；动态色球结论限模拟
related_ids: ["kb_mechanism_atmosphere_hmemory_001", "kb_experiment_paradigm_atmosphere_energyclosure_001"]
---

NRAO 的 Sunspot_Band6 验证教程分原始可见度标定、综合成像、总功率单碟处理和 feathering 合并，成像示例针对 CASA 4.7。它能检查空间尺度与亮度零点处理，不是已确认的静日高速激波序列。另选时序时要核实实际积分、扫描空档、波束、频率和原单位；亮温以 K 表示，不能直接把每波束通量当成 K。

Bifrost 合成的 Band 6 激波例子中，亮温脉动伴随明显的形成高度迁移。因此同一像素的亮温变化不一定是固定高度的温升。不同子带先统一波束与取样，保存总功率有无两套结果，再和光学速度陡变的顺序比较。

以模型中固定几何层温度与随光深移动的合成亮温分别作对照。若只在移动层出现峰值，否定固定层测温解释；若绝对背景或同步性无法恢复，限报相对形态，不推热通量。
