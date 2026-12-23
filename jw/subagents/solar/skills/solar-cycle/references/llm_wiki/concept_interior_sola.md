---
id: kb_concept_interior_sola_001
type: concept
title: "结构反演真正估计的是一段加权平均"
source_type: literature
source_ref: "interior002 arXiv:astro-ph/9905107v1 §2.1–2.2，式1及 SOLA 权衡项 doi:10.1046/j.1365-8711.1999.02785.x; interior015 arXiv:astro-ph/9702162v1 摘要; interior089 https://phys.au.dk/~jcd/solar_models/ 2018-02-16，Problem with Ledoux discriminant"
confidence: medium
status: canonical
valid_range: "绝热、小扰动、同一参考模型上以声速平方和密度为变量的线性反演"
related_ids: ["kb_data_source_interior_models_001", "kb_experiment_paradigm_interior_recovery_001", "kb_concept_interior_surface_001"]
---

按 Rabello-Soares 等式1，太阳减模型的相对频差由两项径向积分、表层项和测量误差组成。两核分别乘 δc²/c² 与 δρ/ρ；平滑频率项还要按相对模惯量 Q 缩放。先统一半径归一化与差值方向，不能把 δc²/c² 直接标成 δc/c。

SOLA 给各模加权，让目标变量的平均核接近指定形状，同时抑制另一变量的交叉核和表层项。压窄目标常要增大权重并放大噪声。若权重为 w、频差协方差为 C，则线性估计方差为 wᵀCw；相邻目标也共享频率，误差会相关。

随解发布实际平均核、旁瓣、交叉核和噪声。换成氦丰度变量要额外引入状态方程；同一频率表不保证系统误差不变。
