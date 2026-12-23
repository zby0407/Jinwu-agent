---
id: kb_concept_diagnostics_drift_speed_001
type: concept
title: "由射电暴频率漂移反推电子束或激波速度：密度与几何条件"
source_type: literature
source_ref: "diagnostics105 doi:10.1051/0004-6361/201732298 §§2.1–2.2、4.2、5.1、5.4，表2、图11; diagnostics107 doi:10.1051/0004-6361:20021413 §§1–2，式(1)–(3); diagnostics108 doi:10.1088/0004-637X/812/1/52 §§2–4，式(1)–(3)、表1; diagnostics109 doi:10.1051/0004-6361/202142201 §1、图1及脚注1; diagnostics117 doi:10.1016/j.asr.2025.10.006 作者稿 §§1–2、3.3，图1、式(1)、附表 A.1–A.2（p.17）"
confidence: medium
status: canonical
valid_range: 固定辐射阶次且能跟踪同一发射区的局部谱段；模型速度并非直接测速
related_ids: ["kb_concept_diagnostics_drift_lanes_001", "kb_concept_diagnostics_drift_profiles_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_mechanism_diagnostics_drift_compression_001", "kb_mechanism_diagnostics_drift_bump_001", "kb_mechanism_diagnostics_image_coherent_001"]
---

先量有符号的 df/dt，标清频率、秒和所用脊线。若电子密度 nₑ 以 cm⁻³ 计，等离子体频率 fₚ 约为 9√nₑ kHz；信号频率 f 近似为 s fₚ，基频取 s=1，二次谐波取 s=2。同一观测频率若改判为谐波，所需密度降到基频解释的四分之一，几何高度却没有固定倍数关系。

在背景静止、阶次不变并忽略差分传播延迟时，沿弧长 ℓ 的链式法则给出 2 d ln f/dt = (d ln nₑ/dℓ) v。沿密度递减方向定义正标高 H=−1/(d ln nₑ/dℓ)，则 v=−2H(df/dt)/f。取径向标高得到的是径向分量。若背景本身随时间变，还要加局地 ∂ ln nₑ/∂t 项；近等密度面上漂移很小也可以运动很快。

Mann 等的 II 类例子中，基带在 720 秒内从 40 降到 14 MHz。文中给出径向约 556 km/s，脚注引用同一事件用 3.5 倍 Saito 模型得到的约 800 km/s。应并报原始频时点、模型、阶次和路径，逐项替换作敏感性检查。若加减速符号随模型翻转，结论停在漂移曲率。
