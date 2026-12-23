---
id: kb_concept_diagnostics_lines_inverse_fip_001
type: concept
title: 反第一电离势效应：Ar XIV/Ca XIV 亮斑与局域成分异常
source_type: literature
source_ref: "diagnostics314 doi:10.3847/1538-4357/ab07c1 Baker et al., §§1, 3.1–3.3, Figs. 4–5, Appendix Figs. 7–9; diagnostics311 doi:10.1051/0004-6361/202140445 Asplund et al., §2, Table 2 and notes; diagnostics313 doi:10.1007/lrsp-2015-2 Laming, §§6.2–6.5, Figs. 5–6"
confidence: medium
status: canonical
valid_range: Hinode/EIS 耀斑热等离子体；限定 Baker 等的谱窗、丰度表和热响应检验
related_ids: ["kb_concept_diagnostics_lines_fip_scale_001", "kb_mechanism_diagnostics_lines_ponderomotive_001", "kb_data_source_diagnostics_lines_eis_calibration_001", "kb_mechanism_diagnostics_dem_ratio_001"]
---

反第一电离势效应（inverse FIP）是低第一电离势元素相对高第一电离势元素比光球更少。Baker 等把高第一电离势的 Ar XIV 194.40 Å 放在分子，把低第一电离势的 Ca XIV 193.87 Å 放在分母，方向恰与常用低对高偏置相反。论文使用的近光球线比基准依赖其氩、钙丰度选择，不能把比值一当成任意仪器、任意温度的边界。

两线靠近，能减小相对定标误差，但氩线蓝翼和钙线附近仍有弱线。原研究分别多峰拟合；在更热的等离子体中，即便成分不变，理论线比也会升高。作者对一处异常斑块用多线约束温度分布复核，反常信号没有消失；这不表示每个高比值像元都通过了同样检验。

在 AR 11429，首次耀斑衰减期环脚出现局域斑块，稍后另一场耀斑同处更接近光球组成。复查应追踪同一足点和周围近光球组成的对照区，保留各扫描步时间、双线误差和分母弱信号掩码。即使异常可靠，单个相对比值仍分不清钙亏损与氩富集；需要第三元素或独立绝对丰度约束才能定向。
