---
id: kb_data_source_interior_tdmap_001
type: data_source
title: "HMI 时距图的选择：拟合算法与传播核是两道选择"
source_type: dataset_doc
source_ref: "interior086 http://jsoc.stanford.edu/HMI/TimeDistance.html Available Data products; interior024 arXiv:1103.4646v1 §1 流程图说明 doi:10.1007/s11207-011-9757-y; interior094 http://jsoc.stanford.edu/HMI/Dopplergrams.html Keywords；Status Notes"
confidence: medium
status: canonical
valid_range: "JSOC 时距 synopHC 说明所列 8 小时分区；非全对流区深流产品"
related_ids: ["kb_concept_interior_travel_001", "kb_mechanism_interior_born_001", "kb_experiment_paradigm_interior_sunwave_001"]
---

JSOC 说明把一天分三段，按 UT 从 00、08、16 时开始。25 个 30°×30° 区域分别跟踪、Postel 投影和计算；说明的深度范围为 0–20 Mm。边缘交叠不等于独立测量，拼接前核查覆盖率、坐标方向和跟踪差旋律。

hmi.tdVtimes_synopHC 的 gabor 与 GB 是两种旅行时拟合。hmi.tdVinvrt_synopHC 的 vx、vy 是东西和南北速度，cs 是波速扰动；查 Gabor/GizonBirch 与 Born/Raypath 选择，逐段核单位，缺块保留缺失。不能把 cs 当温度或把标称层心当点值。

该说明对部分合成图仍写待提供，实际记录要逐期核验。若研究接近对流区底的回流，需要另取长跨度大距离测量，不能外插这些浅层图。
