---
id: kb_concept_atmosphere_frequency_001
type: concept
title: 加热频率相对冷却时间的分类与模型域外样本
source_type: literature
source_ref: "doi:10.3847/1538-4357/ab290c （摘要）; doi:10.3847/1538-4357/ac1514 （摘要）; doi:10.3847/0004-637X/829/1/31 （摘要）"
confidence: medium
status: canonical
valid_range: 活动区闭环群；磁外推加沿场流体正演
related_ids: ["kb_mechanism_atmosphere_hotstrand_001", "kb_concept_atmosphere_timelag_001", "kb_experiment_paradigm_atmosphere_heatingtest_001"]
---

高频或低频指同一细丝上事件等待时间相对冷却时间的长短，不是整个像素亮点出现的次数。多条低频细丝错相叠加也能让光变平滑。模型中改变等待时间会同时改变发射量随温度的斜率、波段时滞及其空间组织。

Barnes 等系列 I 用磁几何与沿场演化合成不同加热频率的 AIA 影像；系列 II 将模型训练的分类器用于观测，报告核心和外围偏好的类别不同，发射量斜率影响很大。这是观测更接近所给模型中的哪一类，并非观测直接标注了频率。

独立留出整片活动区；对热非平衡、不同丰度、背景深度与视线细丝数做域外测试。移除最强特征后核查分类是否稳定；落在所有合成分布之外时标未知。不用同一外推几何生成训练集再把像素随机分割称为跨区验证。
