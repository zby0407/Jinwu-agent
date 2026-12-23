---
id: kb_experiment_paradigm_instruments_triple_raster_001
type: experiment_paradigm
title: 羲和、IRIS 与夸父一号联测：能否判定 Hα 与紫外亮带谁先出现？
source_type: literature
source_ref: "instruments062 https://ssdc.nju.edu.cn/NdchaseSatellite CHASE/HIS 科学数据处理流程、两种模式参数表、RSM 与 CIM 一级 FITS 说明；无署年，2026-12-23 核对; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx v2.2，2023-06/10、2025-01/03、2026-01 变更和 Scientific Data Level Definitions 各相机段; instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments150 doi:10.1051/0004-6361/201424653 §§1–3.1，时间基准与 ISO-8601; instruments154（限摘要） doi:10.1088/0004-637X/772/2/90 摘要，三维辐射磁流体快照"
confidence: medium
status: canonical
valid_range: CHASE/HIS RSM、IRIS SG/SJI 与 ASO-S/LST SDI 实有交叠时；不声称已有三方同场样本
related_ids: ["kb_data_source_instruments_chase_raster_001", "kb_data_source_instruments_lst_sdi_001", "kb_data_source_instruments_iris_hdu_001", "kb_concept_instruments_slit_clock_001"]
---

三种“亮”没有同一个定义。HIS 逐行给 Hα 谱，IRIS 可给 Mg II 窄谱和不同滤片时序，SDI 是 Lyα 通带图。先分别定义相对各自事前背景的线窗增量、SJI 亮度或 SDI 计数率，不能对三列 DN 算物理能量比，也不把不同线的峰序预设成固定高度传播。

1. 以完整排班为分母，先查交叠的时间、视场和实际读出；把 SDI 常规与触发模式分层，保留 LST 发布版与处理级。只有触发段时不估总体发生率。用稳定结构求几何变换，留独立地标检查；不同线形态不相合时不要强行最大化亮核相关。
2. 逐个 HIS 扫描位置与 IRIS 实际缝位构造曝光区间，按位置从 SDI 序列抽取对应帧。对照整图中点与逐缝匹配；注入一条同步移动亮带，按每台仪器的时窗、阈值与模糊重采样，建立假时差分布。
3. 按独立耀斑留出，报可排序比例、时差区间、先后反转率和单台缺测率。仅当先后超出扫描与配准误差且在非触发子集仍成立，才支持该观测定义下的先后；无共同覆盖就停在可行性表，不从相似形态补时序。
