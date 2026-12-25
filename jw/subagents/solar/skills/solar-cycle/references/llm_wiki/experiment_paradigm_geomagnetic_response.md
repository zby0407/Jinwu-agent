---
id: kb_experiment_paradigm_geomagnetic_response_001
type: experiment_paradigm
title: L1 到近地预警：分开评估 Kp 分级与 Dst 负峰
source_type: literature
source_ref: "P65 doi:10.1029/2018sw001994; P61 doi:10.1029/93ja02867; P62 doi:10.1029/ja080i031p04204; P63 doi:10.1029/2006ja012015; S31 https://omniweb.gsfc.nasa.gov/html/HROdocum.html; S32 https://www.swpc.noaa.gov/products/real-time-solar-wind; S37 https://kp.gfz.de/en/data; S38 https://wdc.kugi.kyoto-u.ac.jp/dstdir/"
confidence: medium
status: canonical
valid_range: Geomagnetic storm verification；传播预算不等于可交付提前量
related_ids: [kb_concept_geomagnetic_indices_001, kb_mechanism_magnetosphere_coupling_001, kb_data_source_kp_dst_001, kb_data_source_solar_wind_omni_001, kb_concept_sun_earth_events_001]
---

研究问题：上游实测在扣除延迟后，比仅用已发布地磁指数能多提供多少预警？Wintoft 与 Wik 区分清洗和实时数据；长提前期的相关性可能只是滞后。以下为建议设计。

For geomagnetic storms, retrospective corrections to ACE or DSCOVR input can overstate usable warning time. Kp category errors and Dst minimum depth and timing require different verification windows.

1. 每小时整点签发，冻结已收 L1 位置、速度、密度、GSM By/Bz、传感器及延迟。径向近似下用到参考面的上游距离除以朝地方向速度估传播，各样点按预计抵达时刻归窗。可用预算 = 观测时刻 + 传播时间 − 实际签发时刻，计入下传与计算；已平移 OMNI 不再加一次。传播后仍未知的区段不能偷看实测，注明持续外推或弃权。按实际目标窗起点减签发时刻分组，已开始的窗算临近估计。
2. 对下一完整 UT 三小时 Kp，比较最近已发布等级持续、训练气候分布与耦合模型。报分级混淆、三分级绝对误差及 Kp≥5 的命中、空报、漏报。每个目标窗按提前期分别评分。对未来六个完整小时 Dst，比较持续与注入衰减模型，报小时 MAE、最低值偏差（nT）及到谷时间偏差（h），并列取最早且标记。不得把事后负峰用于选签发点。
3. 连续留出年份，整场磁暴及恢复段不跨集；全时段含安静对照，分主相、恢复和漏报事件审查，按风暴和安静块重抽。检查相对持续模型是否仅延迟复制。若无实时版、坐标或收报记录，只能报告回顾关联；有效预算非正不称提前预警。
