---
id: kb_data_source_instruments_iris_hdu_001
type: data_source
title: "IRIS Level 2：狭缝光谱 SG 与狭缝颚成像 SJI 的联合观测时间轴"
source_type: dataset_doc
source_ref: "instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments120（限摘要） doi:10.1007/s11207-014-0485-y 摘要，SG 与 SJI 波段; instruments132（限摘要） doi:10.1007/s11207-018-1364-8 摘要，仪器定标项目"
confidence: medium
status: canonical
valid_range: IRIS ITN26 §3 的 Level 2 FITS；单次、重复扫描与定缝
related_ids: ["kb_data_source_instruments_iris_radiance_001", "kb_concept_instruments_iris_zero_001", "kb_concept_instruments_slit_clock_001", "kb_data_source_atmosphere_irisl2_001", "kb_data_source_diagnostics_lines_iris_series_001", "kb_data_source_methods_iris_001"]
---

同一 OBSID 描述观测方案，定位一次执行还要开始时间和重复扫描号。由 IRIS mission search 或欧洲 Hinode/IRIS 数据中心取 Level 2；先检查实际下载的窗与滤片。仪器覆盖 Mg II、C II、Si IV 等不等于每个方案均读出这些线。

光谱仪 SG 的主 HDU 只有头，各谱窗分占后续扩展，最后两个扩展存辅助和技术信息。重复 raster 通常每扫一文件；定缝和单次扫描各可只有一文件。第三维在定缝时表示时间序列，在扫描时枚举不同缝位；先对照轴标签与数组语言的轴序。SJI 每个实际滤片每序列一文件，像在主 HDU，不能拿 SG 读法套用。

核对逐曝光辅助表和末尾的来源文件记录。缺帧时 TIME 仍可能是计划时刻，DSRCFIX、DSRCNIX 或 DSRCSIX 可为 −1，共用参数还可能沿用另一探测器。分别给 FUV、NUV、SJI 建有效标记，再交集；只靠时间有值会制造同步的假事件。Level 2 仍需按目标补做辐射和速度零点核验。
