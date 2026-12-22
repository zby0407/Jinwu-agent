---
id: kb_concept_solar_atmosphere_sdo_channels_001
type: concept
title: 太阳大气分层与SDO/AIA-HMI多波段物理对应
source_type: literature
source_ref: "Stenflo 1994 10.1007/978-94-015-8246-9_12、_13 章摘要；邓元勇等 2020 10.3788/IRLA20200278 摘要；国家天文台 https://www.nao.cas.cn/qtsb/202203/t20220330_6416208.html ; Lemen et al. 2012 10.1007/s11207-011-9776-8；Hoeksema et al. 2014 10.1007/s11207-014-0516-8"
confidence: high
status: canonical
valid_range: SDO 时代光球磁测与 AIA 紫外、极紫外成像；怀柔用作观测量对照，不假定同高度或同时可得
related_ids: [kb_data_source_hmi_sharp_001, kb_data_source_flare_benchmark_datasets_001, kb_concept_flare_forecasting_sota_landscape_001, kb_concept_solar_flare_001]
---

选择波段先问观测约束哪一层，不要把同日增亮和磁场变化当成两次独立爆发。邓元勇等（2020）把空间与深空探测视为突破磁场观测困难的方向；这是展望，不是特定仪器优于地基的误差测量。

- Stenflo 第 12–13 章区分 Zeeman 敏感谱线圆偏振诊断纵向磁通和全 Stokes 测量。I 表强度，Q/U 为线偏振，V 为圆偏振；覆盖、时间与空间分辨率、光谱采样和偏振精度须取舍。反演产生的是在模型假设下的场，并非每个像元都测到了唯一三维矢量。
- 怀柔 SMFT 的 Fe I 5324 Å 光球矢量与 Hβ 4861 Å 色球视向磁场不是一列；SDO/HMI 取 Fe I 6173 Å。比较前统一分量、分辨率与光谱响应假设，不能把视向差异直接解释成高度梯度。
- SDO/AIA 1700、1600 Å 可跟踪低层紫外结构和耀斑带；304 Å 对 He II 敏感，171、193、211、335 Å 可追踪不同日冕结构，94、131 Å 有高温响应也有较冷贡献。宽带强度受视线积分、多温响应、曝光与饱和影响，单通道不能唯一反演温度或证明电流片。

先对齐 WCS、盘位、分辨率、曝光、退化校正和实际到达时间；以相同缺测交集比较 HMI 单模态、加 AIA、再加已结算历史。剔除已起爆后才取得的帧，再检查首发与再发、活动区外推和时间外推。增益若只在爆发后或改动样本集后出现，不称前兆技能。
