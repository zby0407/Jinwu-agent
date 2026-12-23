---
id: kb_concept_methods_dem_001
type: concept
title: "AIA 差分发射量的非唯一性：小残差为什么能藏住宽温分布"
source_type: literature
source_ref: "methods149 arXiv:1210.2302v1 摘要、§II 开头; methods150 arXiv:1210.2304v1 摘要; methods151 arXiv:1201.2642v2 摘要、§1 Introduction；图4说明及 RK 行宽讨论（公开片段）"
confidence: medium
status: canonical
valid_range: "日冕光薄响应、同一温度变量和已指定离子模型下的 DEM"
related_ids: ["kb_concept_methods_aia_001", "kb_experiment_paradigm_methods_dem_test_001", "kb_data_source_methods_atomic_001", "kb_concept_diagnostics_dem_inverse_001"]
---

差分发射量（DEM）按温度分配视线柱发射量。离散后，一组通道计数是各温度箱发射量经响应矩阵加权的和。若未知箱数多于独立通道数，存在不改变计数的线性方向；非负性会限制可走距离，却未必只剩唯一解。每 K 与每 log₁₀ T 的密度相差变量变换因子，不能直接比峰高。

Guennou 等分开研究等温与多温输入。在其模拟中，宽多温输入也可能被推向约 1 MK 的近等温解，即使残差允许该模型。等温实验的最佳温度分辨不能移作任意双峰可分辨间隔。

给出两条均可接受的温度分布及预测计数差，检查差异是否超出校准和计数误差。若只有平滑或稀疏先验决定峰数，优先报告宽温区积分及其范围，不从峰的尖锐程度推断环丝数或加热次数。
