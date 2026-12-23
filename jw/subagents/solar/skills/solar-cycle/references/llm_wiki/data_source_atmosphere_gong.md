---
id: kb_data_source_atmosphere_gong_001
type: data_source
title: GONG Hα 科学 FITS 与展示图：接站和尺度冲突
source_type: dataset_doc
source_ref: "https://nso.edu/data/nisp-data/h-alpha/ H-alpha images; doi:10.3847/0004-637X/831/2/123 （摘要；arXiv:1701.02407v1 §II Observations 开头）; doi:10.1088/1674-4527/16/1/001 （摘要）; doi:10.1051/0004-6361/201628771 （摘要）"
confidence: medium
status: canonical
valid_range: NSO NISP 全日面 Hα 强度；不用于谱线速度
related_ids: ["kb_concept_atmosphere_chirality_001", "kb_experiment_paradigm_atmosphere_counterflow_001", "kb_mechanism_atmosphere_injection_001"]
---

NSO 产品说明列单站每分钟、网络错时合成名义上每 20 秒有新图；实际间隔看文件。站端已做暗平场、锐化、几何变换和强度归一。中心生成的展示 JPEG 还用小波压低临边昏暗，科学 FITS 不含那一步。定量轮廓请用 FITS，保留观测站、UTC、版次和归一化单位。

同页处理步骤写重映射半径 900 像素，Spatial resolution 却给 860 像素。两项不能混用。逐文件核对头部尺度和实测盘缘，以重叠站同一结构复查旋转与比例；不一致帧先隔离，不能默选一个数把像素换成 Mm。

可用来定位暗条轴线、首次可见和大尺度消退。例见 2013-06-05 NOAA 11762 的观测 §II：GONG Hα 和 AIA 提供背景时序，不要把 NST 高分辨注入细节归给 GONG。接站跳变或资料空档记为不确定边界。中心波段亮暗不能判红蓝移，波段内消失也不是排质量的直接证据；细倒钩方向须另用足够分辨率资料。
