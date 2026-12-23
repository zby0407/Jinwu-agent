---
id: kb_concept_atmosphere_timelag_001
type: concept
title: 跨通道零时滞：同步变化与真正稳态的差别
source_type: literature
source_ref: "doi:10.3847/0004-637x/828/2/76 （摘要）; doi:10.3847/1538-4357/aad9fb （摘要）; doi:10.1088/0004-637X/807/2/158 （摘要）"
confidence: medium
status: canonical
valid_range: SDO/AIA 时序；有效重叠窗内方差可测
related_ids: ["kb_data_source_atmosphere_lagdata_001", "kb_mechanism_atmosphere_tne_001", "kb_experiment_paradigm_atmosphere_heatingtest_001", "kb_concept_methods_timelag_001", "kb_experiment_paradigm_instruments_lag_window_001"]
---

先定义正号：把后一个通道的序列向前平移一段正时间后与第一个最相关，则称后者滞后。必须同时保存峰值相关、峰所在时差、重叠样本数和两条曲线方差。近常数曲线没有可靠的归一相关峰；程序回填的零不能当物理零时滞。

Viall 与 Klimchuk 指出，强相关且零时滞要求存在同步变化，不能解释为平衡解保持不变。过渡区共同响应是候选之一。另一组环正演中足点加热也可给零或负时滞；重复冷却会有多个相隔整周期的峰。

比较原始与去趋势曲线、共同曝光变化和独立邻区对照，用保留自相关的替代序列给峰的可信度。若零附近峰与旁峰无法分开，标为多解；正时滞也只支持相应响应顺序，不能直接等于加热事件间隔。
