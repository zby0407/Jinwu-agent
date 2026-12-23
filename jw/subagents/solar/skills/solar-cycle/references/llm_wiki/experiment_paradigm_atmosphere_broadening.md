---
id: kb_experiment_paradigm_atmosphere_broadening_001
type: experiment_paradigm
title: Mg II 线宽偏小：速度、物质加载和横向辐射的拆分实验
source_type: literature
source_ref: "doi:10.3847/1538-4357/acb33c （摘要）; doi:10.1051/0004-6361/202450788 （摘要）; doi:10.1088/0004-637X/772/2/89 （摘要）; doi:10.1088/0004-637X/778/2/143 （摘要）; https://sdc.uio.no/search/simulations Step 1 → en024048_hion"
confidence: medium
status: canonical
valid_range: 可读取大气快照并控制谱合成的增强网络
related_ids: ["kb_data_source_atmosphere_synthbox_001", "kb_concept_atmosphere_prd_001", "kb_concept_atmosphere_kfeatures_001"]
---

争议不是速度是否影响线宽，而是它能否独自解释观测。Bifrost 系列比较强调磁拓扑、加载、速度及非平衡过程；MURaM-ChE 的逐柱合成突出速度差，亦留有峰强偏高的残差。两套模型的平均磁通不同就不能把差值归给求解器。

1. 以未修改快照为基准，同一柱固定热力学结构分别保留、压低或去除高度间相对速度，保留整体多普勒平移。再在相近速度跨度内按柱质量和磁通分层；有条件才补三维传输对照。后处理干预不是自洽新大气。
2. 对每组卷积同一 IRIS 线展宽函数并注入经验噪声；按整块网络结构留出，冻结测宽定义。联合评估翼宽、峰距、峰高及未反转比例，用区域重抽给区间，不只拟合平均轮廓。
3. 若速度变化校正线宽却系统恶化峰强或只在一组磁通中奏效，拒绝「速度足够」；若无可比加载范围，判不可识别，而非宣布加载无效。
