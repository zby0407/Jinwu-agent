---
id: kb_experiment_paradigm_instruments_xrt_ratio_001
type: experiment_paradigm
title: XRT 双滤片等温解能预测第三滤片吗？
source_type: literature
source_ref: "instruments124（限摘要） doi:10.5194/angeo-26-2999-2008 摘要，双滤片与 DEM; instruments125（限摘要） doi:10.1007/s11207-013-0368-7 摘要，四种较厚滤片; instruments126 doi:10.1007/s11207-014-0487-9 作者稿§1 误差与像素图说明、摘要; instruments101（限摘要） doi:10.1017/CBO9780511585968.006 第5章 pp.119–163 章摘要"
confidence: medium
status: canonical
valid_range: 准同时的多滤片 XRT；只在给定响应版本与可辨温区内验证
related_ids: ["kb_data_source_instruments_xrt_filter_001", "kb_experiment_paradigm_instruments_dem_test_001"]
---

在等温、光薄且两次采样对应同一柱的近似下，计数率共享一个发射量因子，取比后主要约束温度。已有样本中滤片比与几种 DEM 方法得到相似答案，不说明每种滤片对都单调，更不能证明该柱等温。

建议将滤片序列按观测日分开发与留出，开发组先画日期相关的两滤片响应比曲线，圈出单调且斜率足够的区间，固定背景与检出规则。用相同孔径的曝光校正计数率求温度及发射量，不使用第三滤片调参。弱分母、多个可行温支、饱和和两帧之间快速演化各设不可判代码。

盲算第三滤片，按活动程度报预测与实测差、含共享响应误差的区间覆盖及不可判率。比较更换厚滤片标定与允许双温两种改动；残差若只随滤片版本消失，不能当成弱高温成分。若多次同步观测持续越出误差带，拒绝该等温加响应组合，而非直接指定加热机制。
