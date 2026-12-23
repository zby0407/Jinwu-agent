---
id: kb_concept_instruments_eis_scale_001
type: concept
title: Hinode/EIS 的在轨标定为什么不能再由同一批 AIA 193 独立验证？
source_type: literature
source_ref: "instruments108 https://eispac.readthedocs.io/en/stable/guide/05-prep.html https://eispac.readthedocs.io/en/stable/guide/03-read.html 05-prep: Prepping、Internal Structure；03-read: Reading Data、EISCube; instruments123（限摘要） doi:10.1088/0067-0049/213/1/11 作者稿摘要，全日面拼图与离边观测; instruments122（限摘要） doi:10.3847/1538-4365/ad981f 作者稿 v2 摘要，2007–2022; instruments116 doi:10.1007/s11207-013-0452-z 作者稿§2及§2.1、摘要"
confidence: medium
status: canonical
valid_range: 比较飞前响应、Warren 等 2014 与 Del Zanna 等 2025 在轨研究；不指定单一最新曲线
related_ids: ["kb_data_source_instruments_eis_pair_001", "kb_experiment_paradigm_instruments_aia_eve_001", "kb_experiment_paradigm_instruments_dem_test_001", "kb_concept_diagnostics_dem_calibration_001"]
---

相对标定决定不同波长对同一入射辐亮度的计数比例；绝对标定还要固定共同尺度。EISPAC 文档默认的飞前曲线不含后来所有修订。Warren 等将全日面拼图与 EVE 对照并利用离边深曝光，发现不同波长的灵敏度变化不同；不能只给所有线乘同一个年因子。

Del Zanna 等用 2007–2022 全谱观测和 CHIANTI 10 约束相对有效面积，对 2010 年起的绝对尺度要求与 AIA 193 一致。因此再以这些 AIA 数据的吻合证明绝对精度构成循环。研究另检查 Fe XXIV、Fe XVII 等线比，但同一仪器内的比值对共同增益不敏感。

重算时以同一计数、同一掩膜分别套用明确版本，列出哪些日期、谱线、外部通道和原子参数参加过拟合。未用线对检查相对响应，另找不共享绝对基准的观测审查总尺度。若仅跨波段比值随标定方案改变，先报告响应依赖，不能宣称丰度长期漂移。
