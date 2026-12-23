---
id: kb_data_source_instruments_fmg_ar_001
type: data_source
title: FMG 2-AR 究竟交付了什么磁场，能测哪些活动区量
source_type: dataset_doc
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments064 http://aso-s.pmo.ac.cn/asoswebsite/guide/FMG_Userguide_20230621.pdf; instruments072 doi:10.1007/s11207-023-02236-0; instruments074 doi:10.1007/s11207-024-02326-7"
confidence: medium
status: canonical
valid_range: ASO-S/FMG 纵场活动区裁片；Guide 1.0 例与门户在列产品
related_ids: ["kb_data_source_instruments_asos_archive_001", "kb_experiment_paradigm_instruments_fmg_orbit_001"]
---

全日面矢量磁像仪（Full-disk MagnetoGraph，FMG）是载荷名称，不是每份 FITS 的维度保证。SODC 的 2-AR 提示明确为活动区纵向磁场及滤光图，常规名义间隔 2 分钟，按 NOAA 编号检索。另列 Synoptic，不能把该选项和同一时刻的全盘矢量场画等号。

**实物定位。** 2023 年 Release 1.0 指南 §5.2 以 AR 13285、2023-04-25、文件尾部 bl_v01.fits.gz 为例；read_fmg 返回 800×600×2 浮点数组，示例中第 0 层滤光强度配 HDRWL，第 1 层纵场配 HDRBL。这是读取例，不是所有数据固定尺寸或原始 FITS 扩展号。分别核对头中的单位、时间、图心、像元尺度和裁片范围，核实场强以 G 表示后再作阈值分析。滤光灰度不是横场。

**能做与不能做。** 配准后可研究视向极性分布和同一裁片内的反演线；算磁通须说明投影、面积和近边缘排除，视向分量不是法向分量。若没有横场及其质量和方位消歧信息，不能推出矢量剪切或电流。指南 §3 的总体处理流程不是这些量已经随 2-AR 交付的证明。

复查固定交叠视场和随帧裁片的正负极性总量，再掩掉本影和边界。差异若只出现在裁片移入移出或强场暗核，先查覆盖与非线性；未查到区号不记作零磁通。

核对位置：instruments063 FMG 问号提示；instruments064 §§3–4、§5.2；instruments072 §§2–3；instruments074 §§3.2–4。
