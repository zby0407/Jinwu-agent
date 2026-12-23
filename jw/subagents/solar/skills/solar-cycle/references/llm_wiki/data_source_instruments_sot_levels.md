---
id: kb_data_source_instruments_sot_levels_001
type: data_source
title: Hinode/SOT-SP 从单缝 Stokes 到 MERLIN 和消歧产品
source_type: dataset_doc
source_ref: "instruments114 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1/1.5/2/2.1；MERLIN Application to Hinode/SP Data；2026-12-23 查阅; instruments024（限摘要） doi:10.1017/CBO9780511536250.012 第5章 Solar polarimetry，pp.64–86，公开 Summary（10.1017/CBO9780511536250.006）；第11章 pp.199–219 章摘要（10.1017/CBO9780511536250.012）; instruments144 doi:10.1051/0004-6361/202449269 作者稿引言、表1、摘要"
confidence: medium
status: canonical
valid_range: HAO/CSAC 的 SP Level 1、1.5、2、2.1；非其他团队同名等级
related_ids: ["kb_experiment_paradigm_instruments_sp_joint_001", "kb_concept_instruments_sp_depth_001", "kb_data_source_interior_sp_001", "kb_data_source_methods_hinode_001"]
---

要重拟合 Fe I 630 nm 双线，取 Level 1。每次积分一个 FITS，含波长、沿缝位置和 I、Q、U、V；按指令操作打包。遥测丢失严重的文件会跳过，重组时用实际缝位和时刻留空，不按文件个数强行拼满。1.5 是快速分析，不是 AIA 所说的几何配准级别。

Level 2 将 Milne–Eddington 假设下 MERLIN 拟合参数和辅助量放入多扩展 FITS；读取场强时一同取倾角、填充量、逐 Stokes 拟合残差、终止状态和时间。CSAC 页面读取示例写 EXT=0 而扩展清单从 1 列 Field_Strength；先核实际头标签、维度与读取器的编号，不硬套整数。按头核对 G 和角度，未执行或未收敛不能填零场。

Level 2 方位仍有 180° 歧义，2.1 才另给 ME0 消歧结果。比较电流等带方向派生量时追到同一输入扫描与消歧版本；不能将算法选支当作直接观测。
