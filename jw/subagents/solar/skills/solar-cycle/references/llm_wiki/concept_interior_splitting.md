---
id: kb_concept_interior_splitting_001
type: concept
title: "频率质心、奇次劈裂和旋转核的约定"
source_type: literature
source_ref: "interior030 arXiv:0902.2406v2 §2 图4–6、§2.1 doi:10.12942/lrsp-2009-1; interior082 https://nso.edu/data/nisp-data/helioseismology-mrv1f/ Helioseismic Oscillation Mode Parameters；MTSA; interior083 https://nso.edu/data/nisp-data/helioseismology-mrv1z/ Example mrv1z170721.txt 表头与 ℓ=0 前三行；Technical Specifications; interior074 Lecture Notes on Stellar Oscillations 2014 Christensen-Dalsgaard 第5版 目录 §§7.3–7.7、8–9（仅导读）; interior100 arXiv:2101.08933 摘要 doi:10.3847/1538-4365/abdf5e"
confidence: medium
status: canonical
valid_range: "慢旋转一阶近似；同一多重态、已知 m 的符号和基函数"
related_ids: ["kb_data_source_interior_hmi_global_001", "kb_mechanism_interior_shear_001", "kb_experiment_paradigm_interior_tachocline_001"]
---

简并被打破后，同一 (n,ℓ) 的不同 m 有不同频率。交换 m 与 −m 取反对称部分，可在一阶提取旋转贡献；对称移频不可直接算进旋转。缺失 m 时，剩余频率的算术平均也未必是质心。

GONG MRV1Z 样例约定 L=√[ℓ(ℓ+1)]，在质心上加 L∑aᵢPᵢ(m/L)。表内质心和误差用 μHz，系数和误差用 nHz。MRV1Y、1Z、1J 的多项式基不同；同名 a₁ 不保证同归一化。先在相同 m 网格重建分裂频率，统一循环频率和角频率，再比较。

每个奇次系数仍加权许多深度和纬度。由系数到局地角速度需要旋转核与正则化。高 ℓ 下孤立多重态近似还可能失效；用跨模互谱估计的系数作对照，区分物理耦合与仪器空间泄漏。
