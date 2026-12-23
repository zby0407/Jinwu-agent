---
id: kb_data_source_instruments_nvst_spectra_001
type: data_source
title: NVST 狭缝光谱怎样从原生像素恢复可比较的谱线位移？
source_type: literature
source_ref: "instruments010 doi:10.1007/s11207-017-1178-0; instruments008 doi:10.1007/s11431-019-1463-6; instruments013（限摘要） doi:10.1007/s11207-021-01775-8"
confidence: medium
status: canonical
valid_range: 2017 年 NVST 多波段光谱仪 MBS 方案；采样示例只适于所列相机和合并方式
related_ids: ["kb_data_source_instruments_nvst_levels_001", "kb_experiment_paradigm_instruments_nvst_raster_motion_001", "kb_data_source_instruments_visp_raster_001"]
---

先辨别终端。Cai 等（2017，§2）所述可见光 MBS 与近红外高色散 HDS 共用狭缝、不能同时运行；MBS 的日常谱段包括 Hα、Ca II 8542 Å 与 Fe I 5324 Å。它们不是多通道滤光成像系统的三张单色图（NVST 综述 §§1.1–1.2）。

表1的 Hα 标称采样为 12 mÅ/像素，但 §3 中 2016-03-02 的 PCO4000 实例采用 2 × 4 合并，文中给出 0.024 Å/像素、沿缝 0.164 角秒/像素。若直接套表1，像素差转波长会差一倍。采样间隔也不是光谱分辨元宽度。

重放时按相机、曝光和合并方式匹配暗场；核色散轴与空间轴方向，先处理几何形变，再将平场中的连续谱梯度、缝不均匀、CCD 尘斑和干涉条纹区别处理，之后查谱漂移与强度波动（同文摘要）。这不同于针对短曝光色球图的条纹平场（Liu 等 2021，摘要）。保留修正前后残差和缺陷掩膜。用未参与校正的参考谱线检验漂移是否随缝位或时间残留；无可靠零点时只报相对位移及误差，不把共同漂移当整体流速。
