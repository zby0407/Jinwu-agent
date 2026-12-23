---
id: kb_data_source_instruments_aia_grid_001
type: data_source
title: SDO/AIA 从一级图到 1.5 级：像元几何和光度各做了什么
source_type: dataset_doc
source_ref: "instruments110 https://aiapy.readthedocs.io/en/stable/preparing_data.html https://aiapy.readthedocs.io/en/stable/generated/gallery/replace_hot_pixels.html Preparing（0.12.1）步骤1–6与 Note；Re-spiking 例; instruments116 doi:10.1007/s11207-013-0452-z 作者稿§2及§2.1、摘要; instruments117（限摘要） doi:10.3847/1538-4365/adbaed 期刊摘要；arXiv:2410.08967v2"
confidence: medium
status: canonical
valid_range: JSOC AIA Level 1 全帧；按 aiapy 0.12.1 准备说明，外部分发切片须另查处理史
related_ids: ["kb_experiment_paradigm_instruments_aia_spike_001", "kb_experiment_paradigm_instruments_psf_match_001", "kb_concept_instruments_response_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

AIA 的“1.5 级”通常说明几何配准，不能据此断言已除曝光、校正灵敏度或消除散射。对 JSOC 的 aia.lev1_euv_12s、aia.lev1_uv_24s，先保存记录标识、波段、实际时标、原始曝光、质量与指向表版本；序列名不是无缺口时间轴。已有输出若是 DN/s，不能再除以秒数。

按 aiapy 的处理链，先更新指向；如研究需要，恢复被替换的尖峰值、在一级原像素网格上做点扩散函数反卷积，然后去滚转、统一到 0.6 角秒/像素并居中。通常 1.5 级仅含更新指向与配准。时变退化修正和曝光归一另记，不能从输出像素尺度倒推。0.6 角秒是采样间距，并非两个源可分辨的最小角距。

复查时在同一未饱和结构比较配准前后质心与足够大孔径内的计数率，按单位处理像元面积变化；边界、饱和和插值污染另给掩膜。若漂移仅见于换指向表的日期，先比较重投影残差，而不是报告日面运动。
