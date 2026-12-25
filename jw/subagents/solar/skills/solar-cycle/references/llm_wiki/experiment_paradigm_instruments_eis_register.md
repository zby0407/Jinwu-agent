---
id: kb_experiment_paradigm_instruments_eis_register_001
type: experiment_paradigm
title: 重做 EIS–AIA 配准：滚角、扫描时差和逐缝抖动各占多少？
source_type: literature
source_ref: "instruments127 doi:10.1007/s11207-019-1451-5 作者稿§§2.1–2.2、图1–2; instruments108 https://eispac.readthedocs.io/en/stable/guide/05-prep.html https://eispac.readthedocs.io/en/stable/guide/03-read.html 05-prep: Prepping、Internal Structure；03-read: Reading Data、EISCube; instruments110 https://aiapy.readthedocs.io/en/stable/preparing_data.html https://aiapy.readthedocs.io/en/stable/generated/gallery/replace_hot_pixels.html Preparing（0.12.1）步骤1–6与 Note；Re-spiking 例; instruments141 doi:10.1051/0004-6361:20054262 摘要与正文§1、§1.1.2"
confidence: medium
status: canonical
valid_range: EIS Fe XII 窗与 AIA 193 Å 有共同结构的高信噪扫描
related_ids: ["kb_concept_instruments_hpc_geometry_001", "kb_concept_instruments_slit_clock_001", "kb_concept_instruments_eis_scale_001"]
---

复现入口是 Pelouze 等 §2.2 的 eis_l0_20140810_042212，NOAA 12135，2014-08-10 04:22:12 UT 起。论文使用 1″ 缝、2″ 步距、每步 15 秒，不能把步距当缝宽。以下留出检验是扩展设计，不是论文已给的独立验证精度。

1. 用校正后的 EIS 光谱在 194.969–195.269 Å 求和作形态图，另做双线拟合图核查。AIA 保留实际曝光时刻与指向，分别构造一张扫描中点图和按 EIS 各列位置及时刻从 AIA 序列抽取的合成扫描；有缺口的列不用远处帧填。
2. 分别拟合全图平移、平移加滚角、再加逐缝偏移。用部分沿缝结构求变换，另留沿缝区段或地标验收，按扫描批次重抽；比较边缘和中心的角距残差、归一化强度差及无解列比例。
3. 只在拟合区相关性提高，或偏移在低纹理列跳变，判局域自由度过多。若合成扫描已消除主要残差，不能把中点图的差都解释成机械抖动。即使配准成功，193 Å 通带也不是 Fe XII 单线辐亮度的单位替换。
