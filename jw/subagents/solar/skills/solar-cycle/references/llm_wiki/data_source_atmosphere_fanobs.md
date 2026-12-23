---
id: kb_data_source_atmosphere_fanobs_001
type: data_source
title: 活动区扇环脚的针状体与冠层扰动配对样本
source_type: dataset_doc
source_ref: "doi:10.3847/2041-8213/aa7fb4 （摘要；arXiv:1710.06790v1 §II Observations 首段）; https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3 Level 2；HDU 表、auxiliary metadata、missing exposures; https://sdac.virtualsolar.org/cgi/show_details?instrument=AIA VSO Instrument Details AIA; doi:10.1088/2041-8205/799/1/L3 （摘要）"
confidence: medium
status: canonical
valid_range: AR 12171，IRIS OBS-ID 3820107266，2014-09-26
related_ids: ["kb_experiment_paradigm_atmosphere_frontflow_001", "kb_experiment_paradigm_atmosphere_hotfraction_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

De Pontieu 等 arXiv:1710.06790v1 §II 给出 00:34–01:37 UTC，中心约 (464″, −476″)，IRIS L2 狭缝像有星上 2×2 合并。按 OBS-ID 加时间和指向核查 1330、1400 Å 与同期 AIA 1600、171、193 Å；程序号不能独自指定一次曝光。以各通道曝光、时戳和有效视场交集为准。

保留各波段 DN 与曝光归一的 DN s⁻¹、配准形变、坏帧和宇宙线掩膜。远紫外狭缝像中还有连续谱贡献；不能把 1400 Å 的每个亮点当成纯 Si IV。另有盘面 SST–IRIS 联测发现部分网络亮结构对应快速翼事件，但不同网络区信号不同。

可沿扇环预设弧线比较传播迹线与横向错位的等长对照，避免看见亮斜纹才画路径。若没有同步光谱，不从图像补出多普勒流速；该区样本也不代表极区开放场。
