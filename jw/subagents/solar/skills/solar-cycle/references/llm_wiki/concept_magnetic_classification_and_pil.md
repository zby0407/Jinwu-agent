---
id: kb_concept_magnetic_classification_and_pil_001
type: concept
title: 活动区磁场分类（Hale/McIntosh）与强梯度磁中性线（PIL）前兆
source_type: literature
source_ref: "Schrijver 2007 10.1086/511857 §§2–4、图1/4；Bobra et al. 2014 10.1007/s11207-014-0529-3；Bobra & Couvidat 2015 10.1088/0004-637X/798/2/135；NOAA Solar Region Summary"
confidence: high
status: canonical
valid_range: 活动区耀斑发生率统计、可解释物理基线构建与SHARP/JW-FD磁特征物理解释
related_ids: [kb_concept_solar_active_region_001, kb_data_source_hmi_sharp_001, kb_data_source_jw_fd_v2_001, kb_data_source_noaa_solar_region_summary_001]
---

强梯度磁极性反转线（PIL）说明相反极性在小尺度上靠近。相似总无符号磁通下，强场是否集中于 PIL 周围可能不同；它是活动区复杂度和非势性的线索，不是日冕自由能、触发时间或抛射的直接测量。

## 先分三种代理

- NOAA SRS 的 Hale 磁型描述极性布局，δ 涉及异极本影共享半影；McIntosh 三字母分别刻画黑子群、最大黑子半影和群内分布。两者可和面积、既往耀斑一起作为签发时基线。
- Schrijver（2007）在 MDI 视向磁图上分别阈选超过 ±150 Mx cm⁻² 的强正、负区，分别 3×3 膨胀后取交，卷积面积归一、半高全宽 15 Mm 的高斯核，对绝对磁通密度加权求和得到 R。15 Mm 不是硬截断半径；原始 log R 不是把以 Mx 计的总磁通直接取对数。换分辨率必须核像元面积、核尺度、投影与掩膜，不能移植像素阈值。
- HMI SHARP 的 USFLUX 是径向无符号磁通；TOTUSJZ、TOTUSJH 分别涉及无符号垂直电流和电流螺度。SHRGT45 是剪切角超过 45° 的面积比例，不是平均剪切角。视向图像不能无假设地替代矢量诊断。

## 从相关到预报

从大耀斑回看常见强 PIL，不等于见到强 PIL 就会爆发。原文 §4 的日活动区记录中，log R>2.8 组也仅约 9% 在 24 h 内有 M/X；不是通用概率或独立区计数。匹配盘位、总磁通、面积、既往活动后再加入 R 和矢量参数，按区隔离并向前检验概率技能；若优势随退化或临边剔除消失，先查观测条件。
