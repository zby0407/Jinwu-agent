---
id: kb_data_source_atmosphere_irisl2_001
type: data_source
title: IRIS Level 2 光谱、狭缝像和缺失曝光的联合索引
source_type: dataset_doc
source_ref: "https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3 Level 2；HDU 表、auxiliary metadata、missing exposures; https://iris.lmsal.com/itn26/calibration.html ITN26 §5 Wavelength Calibration、Radiometric Calibration; doi:10.1088/0004-637X/778/2/143 （摘要）"
confidence: medium
status: canonical
valid_range: ITN26 第3、5节；FUV、NUV 与 SJI 分开验收
related_ids: ["kb_concept_atmosphere_kfeatures_001", "kb_data_source_atmosphere_spiculepair_001", "kb_data_source_instruments_iris_hdu_001", "kb_data_source_diagnostics_lines_iris_series_001", "kb_data_source_methods_iris_001"]
---

IRIS Level 2 是处理后的 FITS，不是已经变成物理辐亮度的无缺口时序。以观测起始、OBSID、重复扫描号和实际曝光为联合键。光谱按波窗读扩展，末维在步进扫描对应狭缝位置，在定点模式对应时间；SJI 是随时间变化的面像。不要把一次栅扫标成同一时刻。

从辅助 HDU 的头读各列索引。ITN26 指出缺曝光时 TIME 可能仍填计划时刻，多项参数归零，部分源文件索引为负值；两个探测器共享的元数据还可能来自另一侧。按窗口检查实际信号、曝光和来源，不能仅靠 TIME 排除缺帧。保留 DN、曝光秒、响应版本与波长标定记录。

做谱移时用未受强流污染区域复核近紫外 Ni I 或远紫外 O I 零点；做绝对强度时另作辐射标定。若仅有狭缝像，可研究形态时序，不能补造 Si IV 线型、k3 速度或从属线发射。
