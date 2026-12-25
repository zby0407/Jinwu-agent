---
id: kb_data_source_atmosphere_lagdata_001
type: data_source
title: AIA 多通道冷却时序的分发端、重复帧与背景
source_type: dataset_doc
source_ref: "https://sdac.virtualsolar.org/cgi/show_details?instrument=AIA VSO Instrument Details AIA; doi:10.3847/0004-637x/828/2/76 （摘要）; doi:10.1088/0004-637X/807/2/158 （摘要）; doi:10.3847/1538-4357/ab290c （摘要）"
confidence: medium
status: canonical
valid_range: VSO 的 JSOC、SDAC_AIA 强度产品；非耀斑环
related_ids: ["kb_concept_atmosphere_timelag_001", "kb_experiment_paradigm_atmosphere_heatingtest_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

VSO 的 Instrument Details 表列同一 SDO/AIA 强度观测的不同分发方，表中 JSOC 与 SDAC_AIA 的覆盖起点不同。先查选定通道实际帧清单；两站同一时刻的同一曝光不是两份独立数据。核实处理级别、曝光秒、原始单位、观测时刻、质量位和退化校正版本，区分原计数与已归一数据。

沿共转环段和两侧背景带抽光变，保留未扣背景和不同背景估计。对已确认的 DN 数据按曝光换为 DN s⁻¹；坏帧、截断或遮挡留缺口。对每个通道对输出真实时刻、共同覆盖比例和插值掩膜，不能用零填齐通道序列。

长周期候选要跨多个周期检查同一结构是否仍在，较短时滞检验则需评估通道错时。若背景选择决定时滞符号，限报视线综合变化，不把热端通道直接指认为某根环刚受热。
