---
id: kb_concept_instruments_ao_field_001
type: concept
title: 自适应光学锁定后，整个视场都达到相同分辨率吗？
source_type: literature
source_ref: "instruments025（限摘要） doi:10.1007/978-3-030-98828-9; instruments014（限摘要） doi:10.1007/s11207-007-0315-6; instruments019 doi:10.1007/s11207-021-01881-7; instruments032 https://nso.edu/telescopes/dkist/instruments/dl-nirsp/"
confidence: medium
status: canonical
valid_range: 地基扩展太阳像的局部像质诊断；历史 BBSO 与 DST 数据不提供 NVST 或 DKIST 阈值
related_ids: ["kb_experiment_paradigm_instruments_speckle_validation_001", "kb_mechanism_instruments_seeing_crosstalk_001", "kb_data_source_instruments_vbi_bursts_001", "kb_concept_instruments_dlnirsp_ifu_001"]
---

等晕角描述不同视线上的大气扰动可在何种角距内近似共用；实测自适应光学（AO）增益还取决于校正系统、评价量和目标纹理。二者不能互作一个硬边界。McKechnie（2022，第17章摘要）讨论波段和湍流模型对等晕角的影响；其中恒星像模型不是扩展日面实测。

历史对照：Denker 等（2007，摘要）在 BBSO 与 Dunn 望远镜用谱比和差分像移检查场内变化，发现校正分布有核心与延伸翼，外围仍可能受益；半影丝的方向性本身会污染谱比估计。VBI 仪器文摘要将 AO 与事后重建并列，NSO 的 DL-NIRSP 空间采样说明也明确采样模式和大气会影响实际分辨率。故像元角宽、理论衍射极限、恢复出的纹理宽度须分列。

检验时在同一曝光组按锁定点距离与方位分块，比较安静米粒和半影的方向功率、局部位移残差，并尽可能交换锁定位置复测同一太阳结构。若劣化跟锁点移动，优先考虑场依赖校正；只跟半影方向时应查纹理偏差。没有锁点、视宁度或独立参照，不能用中心小块推断全场点扩散函数。
