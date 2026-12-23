---
id: kb_concept_diagnostics_lines_fip_scale_001
type: concept
title: 第一电离势偏置：把 Si X 与 S X 线强换成相对丰度要经过哪些假设
source_type: literature
source_ref: "diagnostics311 doi:10.1051/0004-6361/202140445 Asplund et al., §2, Table 2 and notes; diagnostics312 doi:10.1088/2041-8205/727/1/L13 Brooks & Warren, §2, Figs. 1–2; diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna et al., §§2.2–2.4, 4.7–4.9, 5, Appendix Fig. 17; diagnostics317 doi:10.1051/0004-6361/202554166 Varesano et al., arXiv v2 §§1.3, 2, 4–6, Figs. 5–6"
confidence: medium
status: canonical
valid_range: 同一发射区的光薄日冕谱；限定光球参照表、原子数据与低对高的比值方向
related_ids: ["kb_experiment_paradigm_diagnostics_lines_sulfur_test_001", "kb_concept_diagnostics_lines_inverse_fip_001", "kb_mechanism_diagnostics_lines_ponderomotive_001", "kb_data_source_diagnostics_lines_eis_calibration_001", "kb_concept_diagnostics_dem_resolve_001"]
---

第一电离势偏置（FIP bias）先要说明分子和分母。以 Si 相对 S 为例，把日冕的元素数丰度比除以光球同一比值；大于一只表示硅相对硫增强。若采用 Asplund 等表 2 的现今光球列，硅和硫的对数丰度为 7.51 和 7.12，参照比是 10 的 0.39 次方，不是两个表值相除。不能混用陨石列；氖、氩等还须看间接来源注释。

Brooks 与 Warren 对活动区外流选 Si X 258.37 Å 与 S X 264.23 Å。先用多条铁线约束发射物质的热分布，以硅线校准尺度，再用假定的光球配比预测硫线。预测硫强度除以观测硫强度才是该方法的偏置估计。原文采用较早的光球表，以极区冕洞作近光球对照；复算时要先恢复原设置再换表。

这一路径依赖硅与铁共同分馏、硫适合作参考及各线热响应处理正确。硫的行为可受磁结构影响，硫线灵敏度下降也会抬高结果。应公开各步预测残差并换独立元素对复查；若只在一条硫线上偏离，不能认定整个活动区低第一电离势元素富集。

复现时还要用跃迁和谱窗核对硅线：Brooks 与 Warren 的预印本图一与计算段标为 258.374 Å，紧接的缩放句写作 258.473 Å，不应据此另选一条线。
