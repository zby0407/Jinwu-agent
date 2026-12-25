---
id: kb_data_source_instruments_eve_level_001
type: data_source
title: SDO/EVE V8：EVS 光谱、EVL 谱线和模拟通带怎么选
source_type: dataset_doc
source_ref: "instruments112 https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf 2024-06-13 pp.3–7、表1–4及11–12、SpectrumUnits; instruments113 https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/146/ https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/147/ 2014146 00、22、23 和 2014147 00 UT，LinesMeta、LinesData、BandsMeta; instruments140（限摘要） doi:10.1007/s11207-010-9520-9 摘要，SURF III 与 2008 探空火箭; instruments148（限摘要） doi:10.1017/S1743921316002234 摘要，会议卷标年2015、在线2016"
confidence: medium
status: canonical
valid_range: LASP Level 2 V008；保留小时文件修订号和实际波段覆盖
related_ids: ["kb_experiment_paradigm_instruments_eve_gap_001", "kb_concept_instruments_eve_blend_001", "kb_experiment_paradigm_instruments_aia_eve_001"]
---

要重算线窗或背景取 EVS；要复用规定窗口取 EVL。两者是全日面辐照度产品，不能返回活动区坐标。MEGS 的探测器计数要经辐射定标；Hock 等所述地面 SURF III 和火箭原型实验不能代替发布版的长期退化订正。

- LASP 的 EV?_L2_YYYYDDD_HH_vvv_rr.fit 按 UT 小时、年积日、版本及修订号命名，归档可 gzip 压缩。V8 新增的谱线接在老表后，并非按波长升序；同一小时若有新修订要冻结所用 rr，不把全部 01 永久叫作初版。10 秒是名义间隔，不等于各波长连续曝光。
- EVS 的光谱辐照度按 nm 给出；EVL 中 LINE_IRRADIANCE 是积分后的 W m⁻²，已归算到 1 AU。先读 LinesMeta 的 NAME、WAVE_CENTER、WAVE_MIN/MAX 与 BLENDS，再按同序索引 LinesData。BAND_IRRADIANCE 混有按 AIA 像素每秒模拟的计数，不能整列当 W m⁻²。使用二极管时另查 DiodeMeta，不把模拟 ESP 带当实测二极管。
- V8 说明的主描述写 8 个 HDU，本卷抽查 EVL_L2_2014146_23_008_01.fit.gz 实有空主 HDU 加 8 个扩展，含 ChannelLinesMeta/Data。用 EXTNAME 找表而非硬编码末表；实物与文档不符时保留清单，不移动列凑数。
