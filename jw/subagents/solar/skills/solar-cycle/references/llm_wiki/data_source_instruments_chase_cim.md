---
id: kb_data_source_instruments_chase_cim_001
type: data_source
title: 羲和 CIM 连续谱：如何区分光球亮斑、平场残差与重复旋转
source_type: dataset_doc
source_ref: "instruments062 https://ssdc.nju.edu.cn/NdchaseSatellite; instruments066 doi:10.1007/s11433-022-1893-3; instruments067 doi:10.1007/s11433-022-1900-5; instruments069 doi:10.1007/s11207-024-02313-y"
confidence: medium
status: canonical
valid_range: HIS/CIM 6689 Å 一级图像；标定实例取自早期在轨资料
related_ids: ["kb_data_source_instruments_chase_access_001", "kb_data_source_instruments_chase_raster_001", "kb_concept_instruments_chase_line_shift_001"]
---

要找秒量级的光球亮度变化，先核对文件是 CIM（continuum imaging mode），不是从 RSM 的 FE 谱窗抽出的“连续谱”。两者的带宽、时刻和背景不同。SSDC-NJU 参数表与任务论文表 2 给 CIM 中心 6689 Å、半高全宽 13.4 Å、采样约 0.52 角秒/像元、名义间隔 1 秒。该间隔不保证目标时段实际连续覆盖，也不等于曝光时间。

**从文件到光变。** Qiu 等 §4 图 7 的早期流水线以暗场、多指向太阳图的 KLL 平场和坐标变换生成一级图。多指向法依赖采集期间光球相对稳定，快速演化可能污染平场。档案说明 CIM 已转至日面坐标，INST_ROT 为 0；不能再套 RSM 的转角。先核对图心、日缘与稳定黑子，再将同一日面小区投回各帧，按头信息核查曝光、单位和缺口。取事件前同区中位强度为分母，报告相对增量及独立静区波动，不把计数直接换成辐射能量。

**可推翻的亮斑。** 同步保留探测器位置与日面位置两套轨迹，用邻近非亮斑区重复测光。信号若固定于坏列、只现于一帧尖峰或随微小配准移动而翻号，不认作稳定光球增强。若图像缺少反投影信息，探测器固定性待核。C2.3 个例图 3 的 CHASE 连续谱指 Fe I 附近，并非本通道的灵敏度检验。

核对位置：instruments062 CIM 参数及图头；instruments066 表2；instruments067 §4 图7；instruments069 §3.3 图3。
