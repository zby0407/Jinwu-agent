---
id: kb_data_source_diagnostics_dem_goes_001
type: data_source
title: GOES/XRS 双通道等温温度为何不等于 DEM 峰温
source_type: dataset_doc
source_ref: "diagnostics210 https://docs.sunpy.org/projects/sunkit-instruments/en/stable/api/sunkit_instruments.goes_xrs.calculate_temperature_em.html 0.6.2 Parameters、Notes 及 2011-06-07 示例; diagnostics230 doi:10.1007/s11207-005-2445-z White 等 摘要; diagnostics231 doi:10.1007/s11207-014-0492-z 摘要，149 个 M/X 样本及 61 个 RHESSI 子样本"
confidence: medium
status: canonical
valid_range: sunkit-instruments 0.6.2 文档口径，太阳软 X 射线全日面通量；非耀斑分级
related_ids: ["kb_concept_diagnostics_dem_measure_001", "kb_experiment_paradigm_diagnostics_dem_hot_001", "kb_concept_goes_flare_class_001"]
---

输入是 XRSA、XRSB 的通量（W m⁻²），不是事件级别。White 等分析 0.5–4 Å 与 1–8 Å；在固定丰度、卫星响应和等温谱下，用两通道比在理论表的可逆段插值温度，再用通量标度求体积 EM。查净通量、背景窗与质量标志，任一通道无效或比值越界时保留缺测，不截成表端温度。

可用文档 2011-06-07 06:20–07:30 示例检查接口，再分别用日冕和光球丰度。核对旧 FITS 与重处理 netCDF 的缩放元数据，不重复撤销历史因子。文档注明仅测试高分辨率 1/2/3 s 数据，长时间平均后取比不是逐时温度的平均。

149 个 M/X 级样本的研究中，GOES 等温温度系统高于同期 AIA DEM 峰温；RHESSI 仅有其中 61 例参与相应比较，偏重高温尾。应将同一候选多温模型前推至各仪器，不直接平均温度或指定某台为真值。
