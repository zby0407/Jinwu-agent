---
id: kb_experiment_paradigm_methods_dissipation_001
type: experiment_paradigm
title: "数值电阻与黏性：先用波标定，再用撕裂模外检"
source_type: literature
source_ref: "methods103 arXiv:1611.05858v2 摘要、§II.1；表3后波衰减分量讨论（公开片段）; methods102 arXiv:0712.2634v1 摘要; methods106 arXiv:1504.07036v1 摘要"
confidence: medium
status: canonical
valid_range: "固定重构、黎曼解法和时间推进的欧拉网格；局部等效而非物性表"
related_ids: ["kb_experiment_paradigm_methods_refinement_001", "kb_mechanism_methods_tearing_001"]
---

磁扰动变弱可以来自数值磁扩散，也可以通过速度场受黏性耗散。Rembiasz 等在 Aenus 用声波、磁声波、阿尔芬波和撕裂增长估计数值输运。其表 3 附近讨论了一个警号：波衰减拟合甚至给出小的负数值电阻，而组合衰减仍为正。作者指出分离小量时的系统误差，不应解释为太阳有负电阻。

建议用周期盒单一傅里叶模，去掉初始瞬变，在仍高于噪声的时段拟合振幅对数斜率。以显式黏性、磁扩散分别可控的参考组标定不同模态的衰减响应，另扫波长、网距、传播角和 Courant 数。若两种响应近共线，只能报组合耗散。

冻结拟合，在未用于标定的电流片上预测线性增长率区间。若更换重构就要重调，或波标定无法解释撕裂模，保留尺度或流型依赖；不能从一次磁能损失反推日冕电阻，也不能把磁扩散率和电阻率混用。
