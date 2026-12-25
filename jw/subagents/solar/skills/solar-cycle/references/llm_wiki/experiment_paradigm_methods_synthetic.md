---
id: kb_experiment_paradigm_methods_synthetic_001
type: experiment_paradigm
title: "逐级退化合成谱：IRIS 看不到双峰，是模型还是仪器"
source_type: literature
source_ref: "methods127 arXiv:1310.1926v2 摘要、§§2.1–2.2; methods117 arXiv:1306.0671v1 摘要、§2 Model atmosphere；peak ratio–velocity 讨论（公开片段）; methods305 https://iris.lmsal.com/itn26/iris_level2.html ITN26 §3.1 Structure / auxiliary metadata; methods306 https://iris.lmsal.com/itn26/calibration.html ITN26 §§5.1–5.4"
confidence: medium
status: canonical
valid_range: "Bifrost 快照到 IRIS 近紫外扫描；需实际采样和线扩展函数"
related_ids: ["kb_data_source_methods_cube_001", "kb_concept_methods_mg_velocity_001", "kb_mechanism_methods_scan_001", "kb_experiment_paradigm_interior_simtest_001"]
---

IRIS 诊断第三篇用约半小时模型序列，原快照间隔 10 秒，合成取每第五帧，共 37 帧。原始快照、实际合成帧和观测曝光是三条时间轴；不能由这批稀疏合成谱验证更快变化。

建议将同一视场的高分辨谱分为原谱、加空间与光谱扩展、加像元和逐缝曝光、再加计数与读出噪声四组。先对强度积分，再量峰距和线宽；不能平均各柱已拟合的峰距。以序列前段定峰识别规则，后段和另一区域盲检。

逐组追踪双峰消失比例、k3 速度偏差和被拒谱的亮度分布。若无噪退化就消峰，不能据观测单峰拒绝动力模型；若完整退化后仍比观测窄，才进一步区分未解析流和转移近似。缺少仪器核时给核宽包络，不把猜定核当标定。
