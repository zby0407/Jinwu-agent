---
id: kb_concept_atmosphere_prd_001
type: concept
title: 非 LTE 共振散射：Mg II 峰和中心反转能否用同一近似
source_type: literature
source_ref: "doi:10.1088/0004-637X/772/2/89 （摘要）; doi:10.1088/0004-637X/772/2/90 （摘要）; doi:10.1051/0004-6361/201731926 （摘要）; doi:10.1007/978-94-010-1715-2 （书摘、目录 _8/_10）"
confidence: medium
status: canonical
valid_range: Mg II h、k 静区正演；不是耀斑大气近似
related_ids: ["kb_concept_atmosphere_kfeatures_001", "kb_data_source_atmosphere_synthbox_001", "kb_concept_methods_mg_prd_001", "kb_concept_instruments_mg_core_001"]
---

非 LTE（非局域热动平衡）下，局部温度不能独自决定原子能级布居与源函数。对共振散射，入射与再发射频率是否相关（部分频率再分布，PRD），和辐射能否从相邻柱传来（空间维数）是两个不同的开关。采用非 LTE 并不意味着两件事都做了。

IRIS 诊断系列 I 在当时计算条件下提出分段折衷：到发射峰用逐柱 PRD，中心凹陷另考察三维完全再分布。系列 II 对谱形和速度、温度的联系来自模拟快照，不是普适标定。Ca II H、K 三维模拟仍有平均峰距偏小的实例；不能把「三维」写成吻合保证。

在同一快照固定原子、速度和边界，先逐柱改再分布，再固定再分布改空间耦合，分报峰比、核心对比度及其在陡峭水平梯度处的残差。缺三维 PRD 组合时不能估计两因素交互项；拼接两段也不是一条自洽物理解。
