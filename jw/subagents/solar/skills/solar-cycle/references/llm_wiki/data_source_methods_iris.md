---
id: kb_data_source_methods_iris_001
type: data_source
title: "IRIS Level 2 的光谱窗、缺失曝光和波长零点"
source_type: dataset_doc
source_ref: "methods305 https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3.1 Structure / auxiliary metadata; methods306 https://iris.lmsal.com/itn26/calibration.html ITN26 §§5.1–5.4; methods127 arXiv:1310.1926v2 摘要、§§2.1–2.2"
confidence: medium
status: canonical
valid_range: "ITN26 §§3、5；FUV/NUV 光谱与狭缝颌像 SJI"
related_ids: ["kb_concept_methods_mg_velocity_001", "kb_mechanism_methods_scan_001", "kb_hypothesis_template_methods_qpp_case_001", "kb_data_source_atmosphere_irisl2_001", "kb_data_source_instruments_iris_hdu_001", "kb_data_source_diagnostics_lines_iris_series_001"]
---

按 OBSID、起始时刻、raster 序号和光谱窗取数。重复扫描通常每次 raster 一个光谱文件，主 HDU 只存头，各科学窗在扩展内；SJI 按滤镜分文件。逐列关联狭缝位置、时间、曝光与 SJI，而非用文件名时刻代表整幅密度图。

自动曝光开启时主头名义曝光未必等于逐帧秒数。缺帧时辅助参数多置零，DSRCFIX、DSRCNIX、DSRCSIX 有 −1 例外；两路都缺时 TIME 仍可为计划时刻。先核对科学数组、来源和质量，再把有效 DN 除以实际曝光；无效曝光留空，不生成静默像素。

自动波长零点会受整缝流动影响。查 NUV 的 Ni I 279.9474 nm 或 FUV 的 O I 135.560 nm，报告静区选择和剩余漂移；全缝都在快速运动时只报相对变化。辐亮度还需响应和几何换算，DN/s 不是绝对能流。
