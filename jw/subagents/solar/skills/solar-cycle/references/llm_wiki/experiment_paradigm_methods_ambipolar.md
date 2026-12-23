---
id: kb_experiment_paradigm_methods_ambipolar_001
type: experiment_paradigm
title: "双极扩散加热在激波前沿和尾迹是否同向变化"
source_type: literature
source_ref: "methods126 arXiv:1912.06682v1 摘要; methods120 arXiv:0709.3751v1 摘要; methods303 https://sdc.uio.no/search/simulations Step 1: en024048_hion、ch024031_by200bz005、en096014_gol"
confidence: medium
status: canonical
valid_range: "部分电离色球、2.5D 广义欧姆律与氢氦电离模型"
related_ids: ["kb_data_source_methods_cube_001", "kb_mechanism_methods_hydrogen_001", "kb_experiment_paradigm_methods_dissipation_001", "kb_mechanism_atmosphere_ambipolar_001"]
---

Martínez-Sykora 等在保留离子–中性相互作用时比较非平衡电离与 LTE，发现相对 LTE，双极扩散加热在激波尾迹较弱、在前沿较强。这里比较的是电离处理对同一项的调节，不是打开广义欧姆律后整层必然升温。

建议以相同驱动和网格做两因素对照：氢氦电离处理 × 双极扩散开关，固定 Hall 项；按速度压缩而非温升定义前沿，在留出激波上分别积前沿与尾迹单位质量加热。另报垂直于磁场的电流、辐射损失、人工扩散与时间步限制。

若细化后差异转由人工扩散承担，或调整分相边界就变号，不支持稳健的相位调节。SDC 的 gol 与 nongol 可先查离子–中性效应，却不能提供完整电离对照；总温升还受压缩和冷却影响。
