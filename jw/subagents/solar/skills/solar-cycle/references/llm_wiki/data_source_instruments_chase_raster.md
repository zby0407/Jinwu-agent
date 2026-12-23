---
id: kb_data_source_instruments_chase_raster_001
type: data_source
title: 羲和 HIS 光谱扫描：怎样从 HA、FE 双窗找回同一处的时间与波长
source_type: dataset_doc
source_ref: "instruments062 https://ssdc.nju.edu.cn/NdchaseSatellite; instruments066 doi:10.1007/s11433-022-1893-3; instruments067 doi:10.1007/s11433-022-1900-5; instruments068 doi:10.1007/s11207-026-02789-w"
confidence: medium
status: canonical
valid_range: RSM 一级 FITS；全日面与局部扫描分开，单点驻留另核
related_ids: ["kb_data_source_instruments_chase_access_001", "kb_concept_instruments_chase_line_shift_001", "kb_experiment_paradigm_instruments_chase_aperture_001"]
---

RSM（raster scanning mode）的“一张全日面”是一段时间内拼接的图。Li 等图 5 的例子从 2021-12-22 06:01:05 扫到 06:01:52 UT；南京大学参数表给全日面名义节拍 60 秒。两者都不是单步曝光，也不能作为两个空间点的固定时差。

1. 用轨道、扫描序列号、首末时刻联结 HA 和 FE 文件，核对 SPECLINE、BIN、视场；一窗缺失保留单窗标志。参数表列 Hα 6559.7–6565.9 Å、Fe I 6567.8–6570.6 Å；实际可用端点从本文件确定。FITS 的轴 1、2、3 依次为沿缝、扫描、波长，数组库显示次序可能相反。
2. 普通与合并模式谱采样约 0.024 与 0.048 Å/像元，仪器谱分辨尺度约 0.072 Å，不可混用。以头中参考像素、参考值和步长重建谱轴，再用静区线心核对单位与索引起点；不要把同一下标跨模式当线心。2022-08-04 在轨调试前后的空间清晰度也须分层。
   南京大学网页头表示例的 CUNIT3 写 angstrom，但 CDELT3、CRVAL3 的单位栏写角秒，CRPIX3 示例为 0.0；文件后缀 FE 与 SPECLINE 示例 FEI 也不是逐字相同。保留原值，以实际头、线心位置及处理说明交叉判断，不按网页单位栏把谱轴当角距。
3. DATE_OBS 指首帧。用 STR_TIME、END_TIME 和实际扫描顺序约束目标行时刻；只有步时与完整帧序列吻合才插值，旋转后仍传递原行时间。顺序或丢步不明，保留整个扫描时间区间。

**反查。** 对相邻扫描的稳定区分别比较固定下标与固定波长的翼部差分（enCHASE §3.3）。若条纹随谱轴重采样消失，先查波长漂移；时间区间重叠的两个亮核不能声称先后触发。

核对位置：instruments062 模式参数表与 RSM 头字段；instruments066 表2、图3、5；instruments067 §§3.3–3.5；instruments068 作者稿 §3.3。
