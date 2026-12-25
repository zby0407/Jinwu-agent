---
id: kb_experiment_paradigm_interior_ringtest_001
type: experiment_paradigm
title: "环图和时距法怎样才算测到同一股流"
source_type: literature
source_ref: "interior023 arXiv:2206.00689v1 摘要 doi:10.1007/s11207-022-02034-0; interior085 http://jsoc.stanford.edu/HMI/Rings.html Sub Surface Flow Maps；Modules; interior086 http://jsoc.stanford.edu/HMI/TimeDistance.html Available Data products; interior016 arXiv:1406.5335v1 §2 式1–2、摘要 doi:10.1051/0004-6361/201423580"
confidence: medium
status: canonical
valid_range: "同一太阳时段、浅层非强磁场重合区域；两种有效分辨率已知"
related_ids: ["kb_data_source_interior_rings_001", "kb_data_source_interior_tdmap_001", "kb_concept_interior_noise_001"]
---

要检验近表层纬向流而非两个图像是否相像。先留整次自转作验证，在其余时段定安静区掩膜、缺口界限和重投影。还原相同跟踪系，核对经向与纬向正号；按时间支持重叠加权时距片，不把最接近的一个八小时图配给整段环图。

把已知剪切剖面经过两套空间和深度响应，选双方均可达到的宽目标核。比较原始对齐与匹配后分纬带偏差、斜率、残差对盘位的依赖。保持共同多普勒输入，单独改变跟踪率、降采样和噪声；Basu 等在其设置中发现分辨率影响较大。

按完整时间块估计成对差，不把共用波场当独立重复。若缺平均核只报地图一致性；若偏差随分辨率变化而消失，不把它解释为真实垂直剪切。
