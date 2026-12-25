---
id: kb_data_source_atmosphere_synthbox_001
type: data_source
title: Bifrost 增强网络 en024048_hion：正演对照箱
source_type: dataset_doc
source_ref: "https://sdc.uio.no/search/simulations Step 1 → en024048_hion; doi:10.1051/0004-6361/201527226 （摘要）; doi:10.1088/0004-637X/806/1/14 （摘要；arXiv:1504.01733v1 §II Synthetic spectra 开头）; doi:10.3847/1538-4357/acb33c （摘要）"
confidence: medium
status: canonical
valid_range: Hinode SDC Europe 的指定非平衡氢模拟，不代表所有 Bifrost 运行
related_ids: ["kb_concept_atmosphere_prd_001", "kb_mechanism_atmosphere_hmemory_001", "kb_experiment_paradigm_atmosphere_broadening_001"]
---

在 Simulations 的第一步选 en024048_hion。档案描述为约 24 × 24 × 17 Mm 的增强网络区域，水平网格间距 48 km、垂直非均匀，含非平衡氢电离；不是同页其他场强或网格的计算。公开模拟论文说明的是可用的三维计算箱，不是望远镜重建。

下载前抄录运行名、快照及可取变量；加载后核实单位、网格位置、竖轴方向、时间间距和电子密度来源。需要第二能级布居却只有总体密度时须另求布居或停止该检验。相邻列、相邻帧和同一磁结构不是独立太阳样本。

建议一份保留原始层结，一份经指定原子模型、波长网格、视角和仪器响应生成合成谱。比较 IRIS 诊断系列所述设置时另核快照身份；箱尺寸相同不能证明是同一次运行。线宽偏差还可能来自磁拓扑与加载量，不能只调微湍动。
