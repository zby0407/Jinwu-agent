---
id: kb_data_source_polar_proxy_001
type: data_source
title: 历史极区前兆代理数据（极区光斑与地磁aa指数）
source_type: dataset_doc
source_ref: "Muñoz-Jaramillo et al. 2012 10.1088/0004-637X/753/2/146 摘要; Harvard Dataverse 10.7910/DVN/KF96B2 Main Limitations、Description、Available Products; Ohl 1976; 10.1007/s11207-026-02702-5 摘要"
confidence: high
status: canonical
valid_range: MWO 光斑年代理及历史地磁前兆；极性赋值、校准与可用性需单独核对
related_ids: [kb_data_source_polar_field_001, kb_concept_polar_field_observable_001, kb_concept_small_cycle_sample_001]
---

极区光斑可延长极场前兆的回算期，却不能增加直接磁场的观测年限。MWO 的亮点计数本身没有正负号；Harvard Dataverse 说明中 1976 年以前的极性按计数极小处反转赋予。用这种符号去检验反转与光斑极小同步，是循环论证。

## 从代理追溯标定

Muñoz-Jaramillo 等（2012）合并四批人工计数，用 MDI 强度图自动计数比较，并用 WSO 极场及 MDI 磁图估计的场和磁通标定。发布说明给出北极 8 月 15 日至 9 月 15 日、南极 2 月 15 日至 3 月 15 日的良好可见期选片，年采样不能解释逐月换号。核文件版本、南北、观测日、误差与赋号标志；按发布页同时引数据集、论文并致谢。

- 查原始 aN/aS 与整合计数，不把 d_Polar_Fac_Unified_2.0.dat 的计数与 e_PField_MWO_WSO_2.0.dat 的场、f_PFlux_MWO_WSO_MDI_2.0.dat 的磁通混列。发布页提供文件名，不代表已核各文件列序。
- HMI 连续谱自动计数（2026 年文，2010–2022 样本）可检查现代口径；地磁 aa 前兆则混有太阳风、瞬变及地球响应，不是另一次极场测量。

## 对照

先在直接观测交集验证，再单报代理延长段。若能取原始计数，只用训练期重标定，在未参与拟合的重叠年查分半球残差；若只能用全期已标定产品，历史外推注明回溯依赖。WSO、MDI 与用它们标定的 MWO 不能算三次独立复现。剔除赋号期或改用无符号量后优势消失，应降低结论强度。
