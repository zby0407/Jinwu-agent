---
id: kb_experiment_paradigm_instruments_eve_gap_001
type: experiment_paradigm
title: EVE 失效日的反例：FLAGS 为零能否保证 17.1 nm 可测？
source_type: literature
source_ref: "instruments112 https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf 2024-06-13 pp.3–7、表1–4及11–12、SpectrumUnits; instruments113 https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/146/ https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/147/ 2014146 00、22、23 和 2014147 00 UT，LinesMeta、LinesData、BandsMeta; instruments157 https://lasp.colorado.edu/eve/2014/05/28/eve-megs-a-power-anomaly/ LASP 2014-05-28 公告前两段"
confidence: medium
status: canonical
valid_range: 2014 年积日 146–147，EVL V008 R01，Fe IX 17.1073 nm；四个小时的文件抽查
related_ids: ["kb_data_source_instruments_eve_level_001", "kb_experiment_paradigm_instruments_aia_eve_001"]
---

不能。短波谱中的负一可能是列填充值，不是负辐照度。先查仪器、线窗和产品版本，再判断是否适用这一案例。LASP 报告 MEGS-A 及共用探测器的 SAM 于 2014-05-26 停测；MEGS-B 等仍可工作。V8 的 LinesMeta 说明短于 33.33 nm 的线依赖 A，失效后仍保留表形状。README 表12 给出处理位与航天器标志，但不能只靠整行标志选择谱线。

复查方法：从 LASP 的 2014/146、2014/147 目录取 EVL_L2_2014146_{00,22,23}_008_01.fit.gz 及 EVL_L2_2014147_00_008_01.fit.gz（花括号逐个展开）。按 LinesMeta 同时选 Fe IX、中心约 17.1073 nm、窗 17.02–17.24 nm；对齐 LinesData 的 SOD、FLAGS、SC_FLAGS 和对应 LINE_IRRADIANCE。对照“仅标志为零”和“还检查仪器可用期与列填充值”。

本卷用 Astropy 8.0.1 实读：四个文件各 360 行，FLAGS 均为零，按上述顺序此线恰为 −1 的行数为 0、0、145、360。146 日 23 时第一条 −1 的 SOD 约 84959.844 s；此前一条已异常偏小。这个边界是样本内的填充值起点，不是认定的硬件故障秒，非负点也不全可信。跨界回归应剔除过渡段；新修订若变化须重报，不能将 −1 规则泛化到所有产品或把缺测拟合成辐照突降。
