---
id: kb_concept_methods_evidence_001
type: concept
title: "光谱模型要不要加速度梯度：证据比与后验预测各问什么"
source_type: literature
source_ref: "methods146 arXiv:1201.5063v1 摘要; methods206 doi:10.1017/CBO9780511791277.004 Gregory 第3章 Summary; methods139 arXiv:1802.05028v1 摘要、§1 Introduction"
confidence: medium
status: canonical
valid_range: "同一谱段、统一噪声定义和正规先验下的大气模型比较"
related_ids: ["kb_concept_methods_posterior_001", "kb_mechanism_methods_scan_001", "kb_concept_methods_pinn_me_001"]
---

比较无梯度 ME 与带深度梯度模型时，模型证据是似然按参数先验积分，不是最大似然。证据比在相同数据上权衡拟合与允许参数空间；给梯度设极宽范围会改变平均似然。后验预测则问拟合后还能否重现未用于选择的谱形，两者不可替代。

Asensio Ramos 等的比较中，中等信噪往往支持较简模型，圆、线偏振都清楚时更复杂模型可能获支持。低信噪偏好简模并不意味着真实大气没有梯度；采样异步也会制造不对称。

先以物理允许范围和仪器校准限定先验，再对不同扫描次序、噪声协方差和梯度范围重算。检查留出翼部或伴线的不对称方向。若证据排序只在忽略逐波长采时才成立，不能把多出的梯度写成实测剪切。
