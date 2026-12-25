---
id: kb_data_source_methods_cube_001
type: data_source
title: "Oslo 太阳大气模拟立方选取：增强网络、冕洞背景与二维广义欧姆律"
source_type: dataset_doc
source_ref: "methods303 https://sdc.uio.no/search/simulations Step 1: en024048_hion、ch024031_by200bz005、en096014_gol; methods116 arXiv:1510.07581v1 摘要、§2 Bifrost；§4 FITS、表2（公开片段）; methods126 arXiv:1912.06682v1 摘要"
confidence: medium
status: canonical
valid_range: "Hinode SDC Europe 目录的三个具名模拟；只核目录与论文，未下载快照"
related_ids: ["kb_concept_methods_radiative_001", "kb_experiment_paradigm_methods_ambipolar_001", "kb_experiment_paradigm_methods_synthetic_001"]
---

选模型先核物理开关。en024048_hion 是含非平衡氢的增强网络：24×24×17 Mm³，504×504×496 点，水平 48 km，竖直 19–100 km。ch024031_by200bz005 的氢用 LTE，磁场布局、底部注入和分辨率也变了。两者之差不能单独测出氢非平衡效应。

en096014_gol 是含双极扩散和 Hall 项的二维时间序列，目录标明氢氦用 LTE；第 280 步另含人工扩散信息，第 308 步列 Fe IX 171、Si IV 1402、Mg II h/k 及 Ca II 8542 合成强度。不能假定每帧都有同一诊断量，更不能把它充当另一篇非平衡氢氦计算。

增强网络论文 §4 的 FITS 按变量分文件，非均匀 z 网格在扩展中；lgr、lge 分别是质量密度和内能的常用对数，磁场单位为 T。按文件头核单位、快照与网格，恢复线性量后用实际层距积柱质量。缺字段标为不可比较，不把未给的耗散置零；不同分发格式须另核字段。
