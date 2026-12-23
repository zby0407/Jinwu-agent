---
id: kb_concept_diagnostics_image_brightness_001
type: concept
title: 从 Jy/beam 到亮温：紧致射电源有多亮
source_type: literature
source_ref: "diagnostics001 https://www.cv.nrao.edu/~sransom/web/Ch2.html Condon & Ransom ch.2 §2.1; diagnostics006 https://docs.astropy.org/en/stable/api/astropy.units.brightness_temperature.html API 定义、beam_area、Examples — VLA synthetic beam; diagnostics031 https://docs.astropy.org/en/stable/units/constants_versions.html Example：physical_constants.set，首次导入前设定; diagnostics009 doi:10.3389/fspas.2020.00057 Nindos 摘要、§§1–2"
confidence: medium
status: canonical
valid_range: 窄频窗、总强度与已知恢复波束；Rayleigh–Jeans 亮温定义
related_ids: ["kb_concept_diagnostics_image_beam_001", "kb_data_source_diagnostics_image_norh_001", "kb_mechanism_diagnostics_image_coherent_001"]
---

同一太阳微波源能在低频图上更亮，却有更小的总通量密度。先问纵轴：比强度 Iν 是单位立体角的量，区域通量密度 Sν 是对它积分；Jy/beam 的峰值也不是任意孔径内的 Jy。对总强度，用 T_b = c² Iν/(2k_Bν²) 表示等效亮温。若输入是每束 Jy，先除以波束立体角再统一到 SI，不能除以像素面积。椭圆高斯恢复束的立体角为 π θ主 θ次/(4 ln 2)，两宽取弧度制半高全宽。

复算 Astropy 的 VLA 示例：5 GHz、15″×15″、1 Jy/beam，在 8.0.1 默认常数下得 217.26584 K；另起进程，在导入 units 前设 physical_constants.set('codata2010')，得 217.26587 K，与示例相符。这是单位换算，不是太阳测量。固定每束读数，两轴宽各加倍应得到四分之一；卷积实际数据时还要检查孔径通量守恒。

光学厚、近等温、热辐射且充满波束时才可近似取电子温度。未分辨源的束平均亮温可能远低于本征值；看到中等亮温不能单独排除稀释的相干辐射。
