---
id: kb_concept_instruments_sp_depth_001
type: concept
title: 从 MERLIN 到 MODEST：深度结构是新测量还是重反演？
source_type: literature
source_ref: "instruments024（限摘要） doi:10.1017/CBO9780511536250.012 第5章 Solar polarimetry，pp.64–86，公开 Summary（10.1017/CBO9780511536250.006）；第11章 pp.199–219 章摘要（10.1017/CBO9780511536250.012）; instruments114 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1/1.5/2/2.1；MERLIN Application to Hinode/SP Data；2026-12-23 查阅; instruments144 doi:10.1051/0004-6361/202449269 作者稿引言、表1、摘要"
confidence: medium
status: canonical
valid_range: SOT-SP 黑子光谱；MODEST 指 2024 论文所述版本
related_ids: ["kb_data_source_instruments_sot_levels_001", "kb_experiment_paradigm_instruments_sp_joint_001"]
---

同一组 Fe I 6301.5、6302.5 Å 偏振谱可产生不同的磁图。CSAC 的 MERLIN 允许源函数沿视线线性变化，磁矢量等参数沿视线保持不变；因此比较多张 MERLIN 参数图不能测出单柱内的垂向梯度。

MODEST 用 SPINOR-2D 做含望远镜 PSF 的空间耦合、随光深变化的反演。论文报告 2006–2019 年 117 个活动区的 942 次观测，侧重复杂黑子；这是可扩充的目录而非全日面随机抽样。不同光深节点的解不等于不同固定公里高度的独立传感器读数，邻像素解也非独立。

在同一批扫描的本影、半影与周边分层比较，两套模型都合成回观测分辨率的 Stokes 谱，尤其看未参与调参的轮廓不对称。若梯度符号依赖节点或杂散光假设而残差相近，保留模型差异，不选择更复杂的图作为真值。
