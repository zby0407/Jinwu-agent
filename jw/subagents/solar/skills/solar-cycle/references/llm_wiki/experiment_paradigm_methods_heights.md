---
id: kb_experiment_paradigm_methods_heights_001
type: experiment_paradigm
title: "多高度磁图的收益来自色球约束还是可调的形成面"
source_type: literature
source_ref: "methods153 arXiv:2312.06823v1 摘要、§II 图1及式(5)附近；SOLIS 视线近似局限（公开片段）; methods158 doi:10.1038/s41550-023-02030-9 Nature Astronomy 摘要; methods117 arXiv:1306.0671v1 摘要、§2 Model atmosphere；peak ratio–velocity 讨论（公开片段）"
confidence: medium
status: canonical
valid_range: "HMI 光球矢量与 SOLIS/VSM 色球视向分量；光深面不等于平面"
related_ids: ["kb_concept_methods_pinn_force_001", "kb_experiment_paradigm_methods_pinn_test_001", "kb_data_source_methods_geometry_001"]
---

Jarolim 等把平均几何高度随位置修正，只移动竖直坐标，再让同一网络拟合多个高度面。模拟与解析场提供体场对照，真实 HMI 与 SOLIS/VSM 例子报告 EUV 形态更吻合；拟合出的起伏仍是模型估计。作者指出将视线近似竖直的局限，远离盘心时尤其不能照搬。

先从已知场按真实视线投影取色球分量；保留真实高度面与体场不参与训练。比较仅光球、额外固定高度、额外可变高度、打乱色球位置四臂。固定网络规模与迭代预算，分报高度偏差、各层矢量误差、场线连接和独立环投影，真实数据只评可观测项。

若打乱色球后也能改善，检查自由度、配准和共同形态先验；若只降低训练边界误差，不支持改善体场。对宽形成层另做高度加权合成，单薄面拟合不能取代谱线形成计算。
