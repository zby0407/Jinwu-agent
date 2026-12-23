---
id: kb_concept_instruments_chase_line_shift_001
type: concept
title: 羲和 Hα 与 Fe I：红翼增强为何不等于整层等离子体下沉
source_type: literature
source_ref: "instruments061 https://www.cnsa.gov.cn/n6758823/n6758839/c6827868/content.html; instruments067 doi:10.1007/s11433-022-1900-5; instruments068 doi:10.1007/s11207-026-02789-w; instruments069 doi:10.1007/s11207-024-02313-y"
confidence: medium
status: canonical
valid_range: CHASE/HIS 一级双窗及二次处理；仅讨论观测者视线方向
related_ids: ["kb_data_source_instruments_chase_raster_001", "kb_mechanism_instruments_chase_filament_001", "kb_experiment_paradigm_instruments_chase_aperture_001"]
---

谱线强度、线心位移、物质速度是三个不同的量。Doppler 位移须相对明确的参考线心；Hα 从吸收转发射、线心反转或多成分叠加时，整条线的重心还会随辐射权重改变。Fe I 邻近连续谱可变，不能把一个固定翼点的增强叫红移，也不能预设 Fe I 在活动区完全静止。

**校准到哪一步？** Qiu 等 §§3.1–3.5 报告了暗平场、谱线弯曲、波长和强度响应等处理，早期版本未含所有坏点与高能粒子尖峰校正。论文讨论绝对强度换算，不意味着每个一级数组已用物理单位。按管理办法第二条，辐射强度标定、速度反演是二级处理示例。核对生成日期、单位和历史后，再以同扫描静区估计零点及其误差。enCHASE 作者稿以 2023-03-29 序列示范残余漂移修正，不代表新旧全库有同一偏移。

**观测与推断。** C2.3 事件 §3.3 图 4 中，Fe I 仍为吸收，而 Hα 出现不对称发射；同一亮核 K1 的矩法和谱线平分线法均示红移，幅值不同，另一亮核 K2 则示蓝移。提取同区前景谱、事件前谱和差谱，分别拟合；积分窗截边、差谱正负抵消、信号低于背景时不报速度，不能把掩膜值零当静止。

在留出的静区重做零点，并改变连续谱区间和翼部掩膜。若符号依赖参考区或只剩单翼强度改变，降为轮廓不对称；即便符号稳定，也不能仅凭两条线确定唯一形成高度或加热机制。

核对位置：instruments061 第2条；instruments067 §§3.1–3.5；instruments068 作者稿 §2、§§3.2–3.5；instruments069 §3.3 图4。
