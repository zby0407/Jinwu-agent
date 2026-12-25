---
id: kb_experiment_paradigm_interior_mixture_001
type: experiment_paradigm
title: "异常 Stokes V 能否排除未分辨的混合极性"
source_type: literature
source_ref: "interior037 arXiv:1408.5796v1 摘要 doi:10.1088/2041-8205/793/1/L9; interior038 arXiv:1003.2863v1 摘要 doi:10.1088/0004-637X/712/2/1321; interior090 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1 / 1.5 / 2 / 2.1; interior091 https://www2.hao.ucar.edu/csac/csac-spectral-line-inversions MERLIN"
confidence: medium
status: canonical
valid_range: "Hinode/SP 消减候选的谱线级反例试验；不依赖单张反演图"
related_ids: ["kb_data_source_interior_sp_001", "kb_mechanism_interior_cancel_001", "kb_concept_interior_tracking_001"]
---

Kubo 等在一个消减位置发现，把 PIL 两侧近似对称的圆偏振谱叠加即可再现异常 V。该反例说明多瓣轮廓不唯一指向磁通被移除的机制，并没有证明现场不存在真实消减。

以邻近两极实测 I、V 为端元，按同一连续谱标度和波长标定，在部分波长拟合非负混合权。对照单分量拟合；在另一条 Fe I 线或留出扫描步检验 V 的瓣位、净面积和噪声归一残差，同时检验 Q、U 是否还需有组织的横场。不要用每个波长独立的权重。

把静止双极模拟退化到相同点扩散与步进后再测假异常率。若简单混合已解释信号，停止拓扑判定；若未解释，还需排查视线梯度和扫描时间差，不能反推必有重联。
