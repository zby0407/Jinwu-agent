---
id: kb_data_source_interior_hmi_global_001
type: data_source
title: "HMI 的峰、窗和反演表不能合并为一个观测量"
source_type: dataset_doc
source_ref: "interior084 http://jsoc.stanford.edu/HMI/Global_products.html Data series；Gap files；Mode parameters; interior011 arXiv:1511.05217v1 摘要 doi:10.1007/s11207-015-0792-y; interior003 arXiv:astro-ph/9908250v1 摘要"
confidence: medium
status: canonical
valid_range: "JSOC Global Helioseismology 所列全分辨率与 vw_V 代理系列"
related_ids: ["kb_data_source_interior_spectra_001", "kb_experiment_paradigm_interior_window_001", "kb_concept_interior_splitting_001"]
---

从 hmi.V_sht_72d 和配对的 hmi.V_sht_gaps_72d 出发，窗为零表示该样本应弃用。去趋势填隙版 hmi.V_sht_gf_72d 有自己的窗；球谐系数的实虚部交替存放，不能把相邻两数当相邻时刻。保留记录键、时间基准、长度及处理版本。

hmi.V_sht_modes 和 hmi.V_sht_modes_asym 分别采用对称与非对称线形；按阶、度和时窗内连接后，读表头核定频率单位。对称表缺 tan(asym) 及其误差列；劈裂系数个数可为 6、18、36，误差为零表示没有拟合。不能给两表套同一列号。

hmi.leakage 的 fdreference 与降采样代理用的 vwreference 不应交换。hmi.V_sht_2drls 给出旋转解、误差及回算系数，不是第二套独立观测。

Larson 等的处理差异是在 MDI 上测出的；可据此设计 HMI 成对比较，不能把 MDI 偏移量直接扣给 HMI。
