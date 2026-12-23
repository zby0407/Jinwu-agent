---
id: kb_concept_geomagnetic_indices_001
type: concept
title: 地磁响应的两只钟：三小时 Kp 与小时 Dst
source_type: literature
source_ref: "P61 doi:10.1029/93ja02867; P64 doi:10.1029/2020sw002641; S37 https://kp.gfz.de/en/data; S38 https://wdc.kugi.kyoto-u.ac.jp/dstdir/"
confidence: medium
status: canonical
valid_range: 地磁扰动等级与磁暴强度；不把负峰和分级互换
related_ids: [kb_mechanism_magnetosphere_coupling_001, kb_data_source_kp_dst_001, kb_experiment_paradigm_geomagnetic_response_001, kb_concept_sun_earth_events_001]
---

Kp 是行星尺度地磁扰动的准对数等级，由台站的标准化 K 指数综合而来，固定 UT 三小时窗，0 至 9 间按三分之一级表示。它刻画窗内扰动范围，不是以 nT 计的均值。ap 是转换后的量，日 Ap 又是另一种聚合。

Dst 是京都 WDC 的低纬地磁场水平分量扰动小时指数（nT）。强磁暴主相常有明显负向变化，环电流增强是重要贡献，磁层顶电流等也会影响原始 Dst；恢复期可以缓慢回升。不能把 Dst 当纯环电流测量，也不能用动压订正量直接冒充原始观测。

强短时扰动可能抬高 Kp 而不产生同窗最深的 Dst 负峰。检验同步性时先把 Kp 峰记为三小时区间，Dst 谷记为小时区间；列重叠率与时间差范围，并列峰或谷保留多解。不可把两个窗起点相减就声称物理响应时延。
