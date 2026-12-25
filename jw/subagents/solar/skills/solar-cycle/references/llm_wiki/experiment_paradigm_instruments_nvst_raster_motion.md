---
id: kb_experiment_paradigm_instruments_nvst_raster_motion_001
type: experiment_paradigm
title: 同步 TiO 能校正 NVST 步扫光谱的哪些时空误差？
source_type: literature
source_ref: "instruments011 doi:10.1088/1674-4527/18/4/42; instruments010 doi:10.1007/s11207-017-1178-0; instruments009 doi:10.1088/1674-4527/ac69b9"
confidence: medium
status: canonical
valid_range: 有对时成像与狭缝记录的 NVST 栅扫；非定点光谱或瞬时二维快照
related_ids: ["kb_experiment_paradigm_instruments_nvst_wing_alignment_001", "kb_data_source_instruments_nvst_spectra_001", "kb_data_source_instruments_visp_raster_001"]
---

沿缝抖动改变同一位置对应的像素，垂直狭缝的移动会令原定等间距扫描重复覆盖或留下空隙。Cai 等（2018，摘要、§2）在无稳像条件下用同步 TiO 等图像估计两个方向的位移，按实测位置重排 Hα 光谱，展示两次栅扫。该方法修复的是采样坐标，不会把先后曝光改成同刻。

建议保存每次曝光的时间、指令步位、沿缝和跨缝位移、几何变换与置信度；预先标定两终端方向和尺度。光谱按 2017 年 MBS 论文所述分开处理几何与平场，再映射到实测网格。每格保留命中次数与时间跨度，空格设缺失；不要借用同一谱线不同翼位的 WHD 配准精度（Cai 等 2022，摘要）作为绝对指向误差。

以指令步位拼接为基线，加“仅沿缝”消融，与双向修正比较。在整次留出的扫描上，用未参与位移估计的缝口特征检查位置残差、孔洞率、重复采样间的谱心差；另用时间错开的 TiO 做负控。若错时同样改善，配准增益不可信。若反向扫描时条纹跟着时序而非太阳坐标移动，保留逐缝时刻，不解释成空间波列。
