---
id: kb_data_source_goes_protons_001
type: data_source
title: GOES 质子通量、SEISS/SGPS 能道与消息记录
source_type: dataset_doc
source_ref: "S33 https://www.swpc.noaa.gov/products/goes-proton-flux; S36 https://www.ncei.noaa.gov/products/goes-r-space-environment-in-situ; S35 https://ccmc.gsfc.nasa.gov/challenges/sep/validation/"
confidence: medium
status: canonical
valid_range: GOES-R 产品层级、能量响应和历史版本；非 XRS 耀斑目录
related_ids: [kb_concept_sep_thresholds_001, kb_mechanism_sep_transport_001, kb_experiment_paradigm_sep_warning_001]
---

先选粒子产品而非软 X 射线。NCEI 的 GOES-R SEISS 中，SGPS L1b 含 1–500 MeV 范围的微分能带以及 >500 MeV 积分道。微分谱带每单位能量，不能直接和 10 pfu 比。优先选有明确下限和时间平均的 L2 积分通量；自行积分须记录响应、能带边界和高能尾处理。

保留主星、仪器、产品级别和处理版本、能量不等号、单位、采样起止、时标含义、质量位、首次可见时刻及重处理日期。SWPC 现产品写 ≥10 MeV，部分历史协议写 >10 MeV；先核响应和定义再映射。跨代、换星先做重叠校验，饱和或缺测编码不作零。NCEI 说明 2017 年 9 月 GOES-16 部分事后重处理资料当时未公开，不可回填实时特征。

消息流另表记录事件 ID、能道、阈值、发布与有效起止、修订/撤回。SWPC WARNING 可为预计开始或持续，ALERT 确认达标，SUMMARY 用于回顾。验证起始预警只取事前有效的 onset warning；保存没有任何消息的监测时段，不能用消息表代替连续观测。
