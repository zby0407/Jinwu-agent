---
id: kb_mechanism_instruments_seeing_crosstalk_001
type: mechanism
title: 为何双光束偏振仪仍会在强度边界产生假偏振？
source_type: literature
source_ref: "instruments016 doi:10.1088/0004-637X/757/1/45; instruments015（限摘要） doi:10.1364/AO.39.001637; instruments020（限摘要） doi:10.1007/s11207-022-01954-1; instruments031 https://nso.atlassian.net/wiki/spaces/DDCHD/pages/3481272321/ViSP+Data+Set+Caveats"
confidence: medium
status: canonical
valid_range: 非瞬时调制的地基 Stokes 测量；视宁度噪声与固定仪器偏振分开检查
related_ids: ["kb_mechanism_instruments_smat_leakage_001", "kb_concept_instruments_ao_field_001", "kb_concept_instruments_stokes_budget_001", "kb_experiment_paradigm_instruments_dkist_polcal_001"]
---

当像移使不同调制状态采到不同的太阳位置，陡峭强度梯度会把很小的位移转成强度差，解调可能把它分到 Q、U 或 V。双光束可同时记录互补信息，但两束配准或增益不一致、跨状态像移相关时，不能假定误差自动相消。ViSP 的双光束设计见2022 年仪器论文摘要，台站 Caveats 的 Introduction 与 Polarization Accuracy 仍列出配准、平衡和视宁度风险。

经典解调效率讨论的是给定响应矩阵的情形（2000，摘要）；Casini 等（2012，§I、摘要）把调制状态之间的时间相关纳入分析。特别注意其 2024 勘误 doi:10.3847/1538-4357/ad6c07 更正了功率谱归一化、频率换算及图7波片模型，替换原图5–7。引用旧曲线给采样频率设下限无效，勘误不是第二组独立观测。

可用同一未偏振强度场，加实测像移序列合成调制曝光，比较零位移、原时序和打乱时序三组，固定总积分。若边缘残差随像移和梯度共同增强且受时序影响，支持视宁度解释；若均匀校准光中也有相同固定图样，先查光路响应。没有状态级记录时只能报告与梯度相关的风险，不能直接删除真实边界偏振。
