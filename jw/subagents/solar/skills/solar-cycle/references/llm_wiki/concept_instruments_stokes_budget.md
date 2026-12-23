---
id: kb_concept_instruments_stokes_budget_001
type: concept
title: 怎样区分偏振灵敏度、解调效率和磁场测量准确度？
source_type: literature
source_ref: "instruments024（限摘要） doi:10.1017/CBO9780511536250; instruments015（限摘要） doi:10.1364/AO.39.001637; instruments017 doi:10.1007/s41116-016-0005-2; instruments018 doi:10.1007/s11207-022-02101-6"
confidence: medium
status: canonical
valid_range: 光子受限的太阳光谱偏振模式；只讨论已标明参考系的线性调制与解调
related_ids: ["kb_mechanism_instruments_smat_leakage_001", "kb_mechanism_instruments_seeing_crosstalk_001", "kb_experiment_paradigm_instruments_dkist_polcal_001", "kb_hypothesis_template_instruments_inversion_degeneracy_001"]
---

探测器记录各调制状态的强度。调制矩阵把入射 Stokes 向量映成这些强度，解调矩阵再估计 I（总强度）、Q、U（相对所定轴的线偏振）和 V（圆偏振）。要另记参考方向、V 符号、是否除以 I 或连续谱；无量纲 V/I 与用 G 表示的磁通密度不是一个观测量。

del Toro Iniesta 与 Collados（2000，摘要）讨论已知调制矩阵下如何优化解调效率。效率描述各分量利用测量信息的能力，不能消除错误响应矩阵造成的偏差。《Introduction to Spectropolarimetry》第5章摘要提醒零点未必已知，空间、时间、光谱分辨率、覆盖与偏振灵敏度也不能同时取优。因此重复测量散布小，仍可能存在稳定的零点偏差；反演还要引入成线模型（2016 年综述摘要）。

选择模式时先固定目标时间尺度与光子预算，分别检验减少线位、扩大空间合并和延长积分的代价。以独立已知输入偏振态比较各分量偏差、噪声协方差和串扰，用未合并序列查信号是否被平均掉。若仅连续谱噪声下降而恢复偏差上升，不能声称磁场更准。DKIST 系统标定论文摘要提供端到端检查思路，不提供跨仪器通用矩阵。
