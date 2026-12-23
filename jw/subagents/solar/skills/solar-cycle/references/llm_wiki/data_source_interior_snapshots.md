---
id: kb_data_source_interior_snapshots_001
type: data_source
title: "Rempel 黑子模型：精细结构快照与波场时间序列不是同一立方体"
source_type: dataset_doc
source_ref: "interior093 https://download.hao.ucar.edu/pub/rempel/sunspot_models/Fine_Structure/Readme Readme: Data format, caveats 1–5; interior092 https://download.hao.ucar.edu/pub/rempel/sunspot_models/Helioseismology/spot_98x18Mm_48x24km_penumbra/Readme Readme: vz_tau_0.01 / az_mean; interior069 arXiv:1203.0534v1 摘要 doi:10.1088/0004-637X/750/1/62"
confidence: medium
status: canonical
valid_range: "HAO 两份公开 Readme 的指定切片；不假设不同文件同轴或同单位"
related_ids: ["kb_experiment_paradigm_interior_simtest_001", "kb_mechanism_interior_dots_001", "kb_experiment_paradigm_interior_sunwave_001"]
---

Fine Structure 的非灰快照每个物理量一个小端单精度文件，cgs，**y 为竖直方向**，vely 正为上升。spot_32x16x32km_ng 阵列 1536×128×1536，只公开顶部 2.048 Mm。核文件字节数与坐标顺序；静日亮度、箱体振荡和局部状态方程切换都有警告，异常区温度不可当真。

Helioseismology 的 spot_98x18Mm_48x24km_penumbra 从运行第 50 小时起提供 25 小时片段。vz_tau_0.01 每 45 秒一帧、256×256、水平采样 384 km；az_mean 是方位平均，phot_mean 是时间平均。此处速度名为 vz，不可沿用快照的 y 轴规则。

前者可做合成谱和空间退化，后者可做波场检验。不得从单快照拟合衰减率，或从平均文件恢复局地传播；按说明引用 Rempel 2012 并保留数据致谢。
