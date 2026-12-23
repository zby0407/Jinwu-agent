---
id: kb_data_source_interior_spectra_001
type: data_source
title: "GONG 从球谐时序到频率表：保留哪一级证据"
source_type: dataset_doc
source_ref: "interior081 https://nso.edu/data/nisp-data/helioseismology-mrvmt/ Helioseismic Network Merged Timeseries；TS_NEFF; interior082 https://nso.edu/data/nisp-data/helioseismology-mrv1f/ Helioseismic Oscillation Mode Parameters；MTSA; interior083 https://nso.edu/data/nisp-data/helioseismology-mrv1z/ Example mrv1z170721.txt 表头与 ℓ=0 前三行；Technical Specifications"
confidence: medium
status: canonical
valid_range: "NSO MRVMT、MRV1F、MRV1Z 所列 GONG 产品；逐档核可用期"
related_ids: ["kb_concept_interior_modes_001", "kb_concept_interior_splitting_001", "kb_experiment_paradigm_interior_window_001"]
---

重拟合需 MRVMT：每个 GONG 月 36 日，ℓ=0–200 分文件，时间轴按分钟。用 TS_START、TS_END 定窗，分别保存观测窗和填隙窗；TS_NEFF 与 GTS_NEFF 的差不能算作新增观测。站间拼接后的谱窗应与功率谱一起检查。

若只查峰形参数，用 108 日三月组合的 MRV1F（ℓ≤150），先查多锥窗平滑、初猜和漏峰剔除。要质心频率或 Legendre 劈裂才取 MRV1Z。后者以中月标识，并非一天的太阳；例如 mrv1z170721.txt 覆盖 GM224–226。

产品页列出 Ni I 676.8 nm、60 s 多普勒采样，始于 1995-05-05；各站在 2001 年不同月份从 256² 过渡到 1024² 相机。跨代研究先固定可比较模集，不能把换代造成的高 ℓ 覆盖变化归于太阳。

按同一 (n,ℓ) 检查缺行和误差。示例头注明部分未定高阶系数误差置零，不给无限权重；形式误差不含全部系统项。相邻两组 108 日窗若共用两个月，统计时不能算作独立样本。
