---
id: kb_data_source_diagnostics_drift_lv614_001
type: data_source
title: LOFAR LV614 事件谱的子带、通量与起止窗核对
source_type: dataset_doc
source_ref: "diagnostics118 doi:10.3847/1538-4365/aeac28 作者稿 v1 §§2.2–2.4、3.5，图4、表3（II 编号2、6；III 编号162）; diagnostics123 doi:10.5281/zenodo.20157853 v0.0.1 Description、ZIP 的 type_2/npy、type_3/npy 文件名及 2024-07-24 0745–0802 II 类数组"
confidence: medium
status: canonical
valid_range: Zenodo 20157853 v0.0.1，2022年6月至2025年8月所选射电暴；非全时段巡天
related_ids: ["kb_concept_diagnostics_drift_lanes_001", "kb_concept_diagnostics_drift_profiles_001", "kb_data_source_diagnostics_drift_wind_001", "kb_experiment_paradigm_diagnostics_drift_profile_test_001"]
---

归档按暴型分文件夹，复测取 npy 数值而非 png 颜色。文件名先给观测开始日期时刻，再给事件起止时分及子带上下界。说明列出时间分辨率一秒，子带号乘 200/1024 得 MHz，通量密度用 SFU。论文以仙后座 A 作带通校准，结合目录选窗；一分钟内有多次 III 类暴时选最强者，弱暴不能据此估计完整发生率。

可先复核 type_2/npy 下 2024-07-24 的 0745–0802 文件。读取所得形状为 1020×162，恰与十七分钟及子带 150 至 311 相符。最大值约 82.044 SFU，零起算列号 62 对应子带 212，即 41.41 MHz，与作者稿表3中 II 类第6条一致。只验证了这个切片，不能据此假定每个文件的时长和掩码都正常。

同表 II 类第2条在 2024-07-16 的起点为 13:25，归档文件名却写 1321。保留两值，回到谱上标明可见起点，未核实前不指定哪一个错。表内漂移率据峰附近拟合，短横线不作零；分钟字段相同也不代表暴持续零秒。按日期、类型和时窗联合配对，编号在不同暴型内会重用。
