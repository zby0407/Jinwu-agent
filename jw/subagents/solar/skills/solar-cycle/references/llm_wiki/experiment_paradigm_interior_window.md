---
id: kb_experiment_paradigm_interior_window_001
type: experiment_paradigm
title: "谱线不对称还是内部变化：匹配窗的峰拟合对照"
source_type: literature
source_ref: "interior003 arXiv:astro-ph/9908250v1 摘要; interior011 arXiv:1511.05217v1 摘要 doi:10.1007/s11207-015-0792-y; interior081 https://nso.edu/data/nisp-data/helioseismology-mrvmt/ Helioseismic Network Merged Timeseries；TS_NEFF; interior084 http://jsoc.stanford.edu/HMI/Global_products.html Data series；Gap files；Mode parameters; interior080 Asteroseismic Data Analysis: Foundations and Techniques 2017 Basu & Chaplin ISBN 9780691162928 出版者简介（仅导读）"
confidence: medium
status: canonical
valid_range: "有原始窗、泄漏响应和相同模式标识的 HMI 或 GONG 片段"
related_ids: ["kb_data_source_interior_hmi_global_001", "kb_data_source_interior_spectra_001", "kb_concept_interior_sola_001"]
---

目标是检验一处声速异常能否由峰拟合造成。Rabello-Soares 等用人工非对称峰测偏差；Larson 等改变 MDI 处理和窗长得到不同参数。以下为针对目标仪器的复查方案。

1. 先按不重叠时段划开发现与验证集。在前段定背景、拟合频带、允许泄漏邻峰及拒绝规则，固定共同模表；另列因拟合失败掉出的模式及盘面活动水平。
2. 对同一观测窗、同一泄漏矩阵分别拟合对称峰与非对称峰。用同一套输入频率合成含随机激发的峰，经过两种真实谱窗，再做相同处理。零差基线是固定输入时不应出现结构变化。
3. 在留段比较成对频差随频率、ℓ 和填充率的分布，把两组差投到同一目标核。若注入零差已重现异常，或共同模式下效应换号，报告窗口或模型依赖；谱线拟合优度提高本身不证明太阳变化。
