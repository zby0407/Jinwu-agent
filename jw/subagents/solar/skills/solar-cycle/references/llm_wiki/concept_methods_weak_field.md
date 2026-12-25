---
id: kb_concept_methods_weak_field_001
type: concept
title: "弱场 Stokes 的可辨组合：填充因子与场强无法任意拆分"
source_type: literature
source_ref: "methods144 arXiv:1102.2068v1 摘要、§II 式(3); methods143 arXiv:0709.0596v1 摘要、§1 Introduction"
confidence: medium
status: canonical
valid_range: "Zeeman 分裂小于线展宽、同一强度轮廓导数及简化双成分模型"
related_ids: ["kb_concept_methods_posterior_001", "kb_experiment_paradigm_methods_quiet_sun_001", "kb_data_source_methods_hinode_001", "kb_hypothesis_template_instruments_inversion_degeneracy_001"]
---

弱场展开给出：V 的一阶项正比于 f B∥ I′，Q、U 的二阶项分别正比于 f B⊥² I″ 乘 cos(2χ)、sin(2χ)。这里 f 是磁性填充因子，χ 是横场方位，谱线常数与正负号依约定。式中 χ 加半周不变，所以测到线偏振也不会自动消除方位二义性。

用同一条线做代数反例：把 f 从 1 改为 1/4，同时把纵场乘 4、横场乘 2，保持方位不变。只要两组都满足弱场条件且 I 的导数相同，三种偏振的这些主项完全相同。提高同一近似式的拟合精度不能拆开它们。

先报数据直接限制的组合量和协方差，再给定空间分辨、杂散光或独立线的额外信息；若新线仍只测同一组合，简并依旧。强场分裂、速度梯度或不同成分线形显著时，反例不再是完整转移解的等价证明。
