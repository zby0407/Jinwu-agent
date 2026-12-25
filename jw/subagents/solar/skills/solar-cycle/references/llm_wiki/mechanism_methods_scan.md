---
id: kb_mechanism_methods_scan_001
type: mechanism
title: "黑子本影闪耀的假下流：顺序扫线把时间演化写进轮廓"
source_type: literature
source_ref: "methods139 arXiv:1802.05028v1 摘要、§1 Introduction; methods305 https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3.1 Structure / auxiliary metadata; methods154 arXiv:2502.13924v1 摘要；PSF grid 与 Stokes 卷积段（公开片段）"
confidence: medium
status: canonical
valid_range: "Ca II 8542 Å 离散调谐；与狭缝空间扫描分开"
related_ids: ["kb_data_source_methods_iris_001", "kb_experiment_paradigm_methods_synthetic_001", "kb_concept_methods_pinn_me_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_instruments_eis_drift_001"]
---

调谐滤光器在不同时间测蓝翼、线芯和红翼。若激波恰在扫线中抵达形成层，把各点当同一时刻会拼出不存在的偏移和不对称。Felipe 等用 MANCHA 波动模拟和 NICOLE 非 LTE 合成，发现闪耀早期即便真值上流也能反演成强下流，场强还会伪变；并非全程不可信。

按真实波长次序与曝光生成逐点样本，并生成同一中点的瞬时全谱、反序扫描和更快扫描。固定反演器与初值集合，在未调参的闪耀上比较速度符号错判、场强突跳与误差相位。反序使异常翻转而瞬时谱无异常，支持采样解释。

IRIS 的沿缝光谱与跨缝 raster 不是同一种扫描，不能照搬调谐偏差。给时空平滑模型更多权重也不能恢复从未同时测到的轮廓，应先改观测算子。
