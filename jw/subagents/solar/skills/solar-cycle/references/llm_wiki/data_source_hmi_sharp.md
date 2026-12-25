---
id: kb_data_source_hmi_sharp_001
type: data_source
title: SDO/HMI 视向磁图与 SHARP 矢量活动区：选型、掩膜和延迟
source_type: dataset_doc
source_ref: "JSOC http://jsoc.stanford.edu/HMI/Vector_products.html ; http://jsoc.stanford.edu/HMI/Magnetograms.html ; Hoeksema et al. 2014 10.1007/s11207-014-0516-8 §§2.2,4–7；Bobra et al. 2014 10.1007/s11207-014-0529-3 §§2–5,7–8、表2–3、附表 A.7–8"
confidence: high
status: canonical
valid_range: SDO/HMI观测期内的HARP/SHARP近实时或定标活动区磁场产品；具体series、segment和QUALITY须声明
related_ids: [kb_concept_full_disk_active_region_forecast_001, kb_experiment_paradigm_flare_chronological_backtest_001]
---

SDO/HMI 与怀柔交叉标定要先选同类观测。JSOC 的 hmi.M_45s 或 hmi.M_720s 是 Fe I 6173 Å 视向磁通密度（Mx/cm²），前者追快速变化，后者噪声较低；不能直接当径向场。活动区 SHARP 切片也不是极区全日面图。

## 产品和时间

- hmi.S_720s 提供 Stokes；VFISV 在 Milne–Eddington 假设下反演，hmi.ME_720s_fd10 尚未消除 180° 方位歧义，hmi.B_720s 为全日面矢量产品。检查消歧方法、置信度和弱场噪声掩膜。轨道相对速度和盘位能造成日变化，比较同一 UTC 时段或分速度检验。
- 45/720 s 是输出步长，不是单次曝光。JSOC 对 M_720s 说明组合 1260 s；Hoeksema 等 §2.2 的历史 Stokes 插值支持窗为 1350 s，不能移作所有年代和产品的延迟。保存系列、主键、segment、观测支持窗、T_REC（TAI 时槽）、实际可获取时刻与版本；转 UTC 用适用日期的闰秒表，不写死偏移。

## SHARP 复查路径

1. 按 HARPNUM、T_REC 取 hmi.sharp_720s（CCD）或 hmi.sharp_cea_720s（等面积投影）。CEA 的 Br 指局地径向，Bθ 向南，Bφ 向西。核 QUALITY 位和 WCS，缺测、低置信像素不当零场。
2. 复查 Bobra 等文中参数时，用 BITMAP≥33 且 CONF_DISAMBIG=90，核 CMASK 贡献像素数；USFLUX 是径向场绝对值的面积积分。重算与关键词不符时先比掩膜和版本，形式误差不包含所有系统误差。
3. _nrt 快报与最终版分开，记录 H_MERGE、编号和边框变化。最终框可利用整段寿命，不能替代实时输入。HARP 可跨多个 NOAA 区或无编号；按时间建映射，核跨分区重复。无历史到达时间时只能作回顾检验。
