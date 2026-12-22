---
id: kb_data_source_cme_catalogs_001
type: data_source
title: LASCO、DONKI、近地 ICME 表与 Earth CME Scoreboard 的配对
source_type: dataset_doc
source_ref: "S27 https://cdaw.gsfc.nasa.gov/CME_list/catalog_description.htm; S28 https://izw1.caltech.edu/ACE/ASC/DATA/level3/icmetable2.htm; S29 https://ccmc.gsfc.nasa.gov/DONKI/guide/data-reference/; S30 https://ccmc.gsfc.nasa.gov/scoreboards/cme/earth/; P50 doi:10.1007/s11207-010-9568-6; P52 doi:10.1029/2018sw001962; P53 doi:10.1029/2024sw003951"
confidence: medium
status: canonical
valid_range: 不同目录、测量前沿和签发版次之间的交叉核对
related_ids: [kb_concept_cme_impact_001, kb_mechanism_cme_propagation_001, kb_experiment_paradigm_cme_arrival_001, kb_data_source_solar_wind_omni_001]
---

从源端建全集，不从已命中的名单倒推分母。建议建三张表，以下是归一化字段而非各站 API 原字段名。

1. source：LASCO/CDAW V2 的 C2 首现 UTC、中心位置角、角宽或 Halo、线性天平面速度、质量备注和图像覆盖。首现不是起爆，事后全段拟合速度不一定在首帧可见。补 DONKI 目录、活动 ID、分析版本、观测器、经纬度、半宽、速度与测量类型，分别留 LE 主前沿和 SH 激波前沿。最终选定的关联只作核验线索。
2. forecast：每版签发、实际可见时间、输入截止、方法、目标天体、预测命中与预计到时。CCMC Earth CME Scoreboard 收集事前提交；只在同批次同截止比较，未提交不算预报未命中。Riley 与 Kay 的评分板样本有重叠，后者还包含无激波时的替代到时；不能合并为两次独立检验。
3. in_situ：Richardson–Cane 表的 disturbance、ICME start/end、有关联的太阳源与备注；核对冲击类型及原位速度、密度、磁场跃变。缺起点、无激波、数据缺测分码。源与原位之间另建多对多关系表，列候选时窗、证据、复核人和冲突。只按时间最近配对会把重复爆发或共转压缩当同一事件。
