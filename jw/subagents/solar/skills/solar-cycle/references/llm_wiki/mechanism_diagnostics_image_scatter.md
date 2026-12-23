---
id: kb_mechanism_diagnostics_image_scatter_001
type: mechanism
title: 米波视源的膨胀和超光速质心
source_type: literature
source_ref: "diagnostics023 doi:10.1038/s41467-017-01307-8 Kontar 等 摘要; diagnostics024 doi:10.1051/0004-6361/202038518 Murphy 等 摘要，34.76 MHz; diagnostics025 doi:10.1051/0004-6361/202037733 Zhang 等 摘要，26.56 MHz"
confidence: medium
status: canonical
valid_range: LOFAR 精细结构的角尺度和表观轨迹；非动态谱频漂测速
related_ids: ["kb_concept_diagnostics_image_beam_001", "kb_concept_diagnostics_image_brightness_001", "kb_mechanism_diagnostics_image_coherent_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_mechanism_diagnostics_drift_striae_001"]
---

拟合图像椭圆得到的是本征源、传播核与仪器响应的合成。即使扣掉恢复束，日冕密度起伏的散射和系统折射仍能展宽、移动视源。Kontar 等以短时精细结构说明传播可主导空间特征；Murphy 等直接拟合可见度，在 34.76 MHz 得到约 18.8′×10.2′ 的半高全宽，并指出由波束合成图反推的起伏幅度可能偏大。两者并非“有散射”和“无散射”的对立。

Zhang 等在 26.56 MHz 得到基频视源约 4c 的表观运动，而同频谐波视源小于 0.02c。比较的是不同时段的亮度分布，并非同一团电子的位置，不能用来推断超光速输运。

保留时频窗内长短基线，比较图像与可见度拟合；改变积分时间、基线截断及散射核，联合预报尺寸、质心和衰减。只匹配面积不能唯一确定密度起伏幅度；若长基线无信噪，给分辨率相关界限。
