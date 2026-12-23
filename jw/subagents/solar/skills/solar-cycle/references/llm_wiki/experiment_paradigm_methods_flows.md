---
id: kb_experiment_paradigm_methods_flows_001
type: experiment_paradigm
title: "归一化流反演能否保留多峰，而不只是更快给出一张磁图"
source_type: literature
source_ref: "methods147 arXiv:2108.07089v2 摘要、§1 Introduction; methods157 arXiv:1804.06788v2 §§2–3、§4 图3与§5.1 公开片段; methods143 arXiv:0709.0596v1 摘要、§1 Introduction"
confidence: medium
status: canonical
valid_range: "固定训练先验、谱窗、仪器和噪声族的摊销后验估计"
related_ids: ["kb_experiment_paradigm_methods_sbc_001", "kb_concept_methods_posterior_001", "kb_concept_methods_pinn_me_001"]
---

Díaz Baso 等对 ME 和非 LTE 反演展示了归一化流的后验估计。训练在给定参数空间进行，快速生成的是学习到的条件分布；不是换一条谱线或一台仪器后仍然正确的通用后验，也不是只输出点估计的物理约束网络。

从独立母大气留出弱偏振、方位多解和罕见梯度样本。用相同先验与似然的充分混合参考链比较各峰概率、参数对相关、可信区间覆盖及合成谱残差；同时计入训练成本和每份样本成本，不能只报单次推理。

再单独注入不在训练中的杂散光、波长漂移与分辨率变化。若域内校准通过而域外丢峰，标记超出适用域，回到显式似然复核。即便两法相符，也可能共同错用同一大气模型。
