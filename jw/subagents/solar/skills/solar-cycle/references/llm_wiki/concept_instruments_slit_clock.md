---
id: kb_concept_instruments_slit_clock_001
type: concept
title: 两次曝光真有先后吗？狭缝扫描（slit scan）、曝光中心与缺帧
source_type: literature
source_ref: "instruments150 doi:10.1051/0004-6361/201424653 §§1–3.1，时间基准与 ISO-8601; instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments108 https://eispac.readthedocs.io/en/stable/guide/05-prep.html https://eispac.readthedocs.io/en/stable/guide/03-read.html 05-prep: Prepping、Internal Structure；03-read: Reading Data、EISCube; instruments112 https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf 2024-06-13 pp.3–7、表1–4及11–12、SpectrumUnits"
confidence: medium
status: canonical
valid_range: IRIS、Hinode/EIS 和 EVE 文件的时标核查；非跨深空任务精密授时
related_ids: ["kb_data_source_instruments_iris_hdu_001", "kb_data_source_instruments_eis_pair_001", "kb_experiment_paradigm_instruments_fe_delay_001"]
---

同样写成 ISO 日期，不代表同一时标、参考位置或积分相位。对每个空间样本分别记录起止时刻、时间系统、曝光时长、参考位置、是否真实曝光以及不确定度。不能先把时间四舍五入到分钟再判先后。

- EISPAC 的 times/date_obs 是逐扫描位置的起点；配 exposure_times/duration 才能算中心。IRIS 辅助 TIME 可能保留计划时刻；必须先核来源与曝光，且要查清相对时间原点。EVE 的 SOD 已指 UTC 日内的积分中心，TAI 列以 1958-01-01 为起点，不能直接拿秒数相减或再加半帧。
- 将有效测量转换到声明的共同参考系；若视点导致的光程差与待测延迟相当，须在对应观测几何下区分到达和发射时刻。原始时标或参考位置不明则保留为系统误差，不套固定偏移。
- 定义事件起始为最后可信未检出和首次可信检出之间的区间，计入积分宽度与缺口。若甲最晚可能起点早于乙最早可能起点才能判甲先；否则报告未分辨。此法给观测阈值的先后，不给能量传播速度。
