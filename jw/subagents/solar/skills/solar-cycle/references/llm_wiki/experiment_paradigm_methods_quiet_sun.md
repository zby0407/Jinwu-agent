---
id: kb_experiment_paradigm_methods_quiet_sun_001
type: experiment_paradigm
title: "宁静太阳是否偏水平：层级推断与偏振筛选的对照"
source_type: literature
source_ref: "methods145 arXiv:1410.5953v1 摘要; methods144 arXiv:1102.2068v1 摘要、§II 式(3); methods314 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Brief description, Level 1、1.5、2、2.1"
confidence: medium
status: canonical
valid_range: "Hinode 宁静区弱偏振视场；视线倾角与当地竖直倾角须区分"
related_ids: ["kb_concept_methods_weak_field_001", "kb_concept_methods_posterior_001", "kb_data_source_methods_hinode_001"]
---

逐像元最优倾角的直方图会把噪声和简并一起计成太阳分布。Asensio Ramos 等在 Hinode 样本的层级分析得到略偏水平、又接近准各向同性的分布。它约束的是该视场及模型下的总体，不是每个像元都可测到横场。

固定盘位、偏振噪声和方位约定，构造各向同性与偏水平两种注入总体。各向同性应在方向余弦上均匀，不能直接用倾角均匀作零假设。带入真实采样与杂散光，比较最优解直方图、含弱信号的层级模型、只留强线偏振三组。

以独立扫描块检验倾角分布和 Q/U/V 振幅分布能否同时恢复。按空间块估不确定性，防止把同一分辨元内像元当独立样本。若各向同性注入也得到同等偏好，或只在强信号筛选后出现，不宣称宁静太阳普遍横场占优。
