---
id: kb_concept_diagnostics_dem_inverse_001
type: concept
title: 为什么残差很小的 DEM 仍可有不同温度峰
source_type: literature
source_ref: "diagnostics203 https://www.osti.gov/biblio/5734250 Craig & Brown，OSTI 5734250 出版摘要; diagnostics213 https://www.osti.gov/etdeweb/biblio/7325680 Craig & Brown，ETDE 7325680 摘要; diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要; diagnostics214 doi:10.1051/0004-6361/201117576 Hannah & Kontar 摘要及引言末正则化讨论"
confidence: medium
status: canonical
valid_range: 多通道宽带或谱线离散反演；局部线性、响应核和误差模型给定
related_ids: ["kb_concept_diagnostics_dem_measure_001", "kb_concept_diagnostics_dem_resolve_001", "kb_experiment_paradigm_diagnostics_dem_benchmark_001", "kb_concept_methods_dem_001"]
---

以每箱柱发射量 x 为未知，y≈Kx。若有六个有效通道、三十个温箱，矩阵秩最多为六；非负性会排除部分解，却不自动给出三十个独立温度测量。相邻响应相似还会使某些方向上很小的计数扰动变成很大的温度重排。Craig 与 Brown 对热 X 射线谱的早期警告针对恢复完整分布，并非否认能约束某些矩。

无量纲反例：设两个通道对冷、中、热三箱的响应依次为 (1,1,0)、(0,1,1)。仅中箱发射 (0,1,0) 和冷、热各有一份 (1,0,1) 都给出 (1,1)，连总量都不同。这是代数示例，不是 AIA 响应值。

一个可执行的比较是用同一协方差白化残差，分别求加平滑惩罚的非负解和容许测量误差的非负线性规划解，写清基函数、平滑阶数、边界和选参法。前者压低剧烈起伏，后者取决于目标函数与字典；二者都不是新增观测。

在可接受残差内分别极小、极大化目标温带的积分 EM。若峰形变化大而积分界紧，优先报告积分；若端点箱上界仅由人为截断提供，则写无有效上界。不要把某个求解器收敛等同于真解存在且唯一。
