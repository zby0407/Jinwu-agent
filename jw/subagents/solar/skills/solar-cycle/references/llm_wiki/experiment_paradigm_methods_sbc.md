---
id: kb_experiment_paradigm_methods_sbc_001
type: experiment_paradigm
title: "模拟校准 SBC 能否发现反演程序偏差，不能证明什么"
source_type: literature
source_ref: "methods157 arXiv:1804.06788v2 §§2–3、§4 图3与§5.1 公开片段; methods147 arXiv:2108.07089v2 摘要、§1 Introduction; methods144 arXiv:1102.2068v1 摘要、§II 式(3)"
confidence: medium
status: canonical
valid_range: "可从先验生成真值并抽后验样本的连续参数；同生成模型内的验证"
related_ids: ["kb_experiment_paradigm_methods_flows_001", "kb_concept_methods_posterior_001", "kb_concept_methods_weak_field_001"]
---

先从已声明先验抽大气和干扰量，正演并按似然加噪，隐藏真值，用待测反演器产生后验样本。在正确模型下，给定合成数据，真值和独立后验样本来自同一条件分布；真值在 M 个样本中的秩应在 0 至 M 间离散均匀。并列值要随机打破或另作离散处理。

对独立模拟重复，分别画 B∥、填充因子及两者乘积的秩图和模拟波动带。比较参考采样器与快速网络，先检查链的自相关和混合；用故意缩小噪声的反演作阳性故障对照。不要把训练谱再次拿来校准。

偏斜提示偏差方向，两端过多可能是后验过窄或样本相关；逐步换生成器和采样器定位。平坦边缘秩不能排除联合错误，更不能说明太阳服从所选先验。增加未建模梯度的压力测试须单列，不再要求同一均匀性定理成立。
