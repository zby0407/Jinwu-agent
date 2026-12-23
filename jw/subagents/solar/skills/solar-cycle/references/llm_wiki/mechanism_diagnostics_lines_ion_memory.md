---
id: kb_mechanism_diagnostics_lines_ion_memory_001
type: mechanism
title: 过渡区非平衡电离：为什么 Si IV 与 O IV 的亮度比能记住加热历史
source_type: literature
source_ref: "diagnostics318 doi:10.3847/0004-637X/817/1/46 Martínez-Sykora et al., §§2, 3.1, 4.1–4.2, 5; diagnostics310 doi:10.3847/1538-4357/aaf46e Kerr et al., §§2–3, Figs. 4–7; diagnostics323 https://iris.lmsal.com/itn26/itn26.pdf Release 1.0, §§3.1, 5.1–5.2, 6.4"
confidence: medium
status: canonical
valid_range: 动态过渡区与 IRIS 同步光谱；不把二维模拟等同于真实耀斑大气
related_ids: ["kb_data_source_diagnostics_lines_iris_series_001", "kb_concept_diagnostics_lines_si_opacity_001", "kb_concept_diagnostics_lines_fip_scale_001", "kb_mechanism_diagnostics_dem_nei_001"]
---

电离平衡用当下的局地条件决定离子分布。如果加热、冷却或物质输运快过电离与复合，等温的两团等离子体也可能因温度历史不同而含有不同比例的 Si³⁺ 和 O³⁺。此时线强改变不要求元素总数改变，按平衡峰温给两线指定固定形成层会遗漏这一点。

Martínez-Sykora 等比较 IRIS 多类日面目标及二维数值大气。观测中 Si IV 与 O IV 的强度比随 Si IV 亮度而变，具体关系随区域而异；对同一模拟改用时变离子布居，能再现部分平衡合成难以解释的分布。模拟以动态纤维和冲击为主，缺少磁通浮现等过程，不能据此认定所有耀斑谱均由电离滞后支配。

建议在相近亮度下分开升温支和冷却支，对同一热历史分别合成平衡及非平衡谱，再按实际曝光、背景和检出限取样。尤其要模拟用同一条 Si 线同时构造横轴和比值造成的相关，并保留 O IV 弱到未检出的上限。如果光深、噪声或几何混合就能重现差异，不能声称测得电离时间，更不能仅由线比反推丰度异常。要区分的量是布居的响应时间，不是两条线在图像上的亮度峰值间隔。
