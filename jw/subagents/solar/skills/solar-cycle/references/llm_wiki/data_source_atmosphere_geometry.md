---
id: kb_data_source_atmosphere_geometry_001
type: data_source
title: AIA 与 STEREO/EUVI 双视角的环长约束
source_type: dataset_doc
source_ref: "https://stereo-ssc.nascom.nasa.gov/publications/CMAD/secchi/STEREO_SECCHI_EUVI_CMAD.pdf CMAD Rev.2，2026-04-15，§1; https://sdac.virtualsolar.org/cgi/show_details?instrument=AIA VSO Instrument Details AIA; doi:10.1088/0004-637X/736/2/102 （摘要；arXiv:1105.2191v1 §2.2 Observations and Location）"
confidence: medium
status: canonical
valid_range: 有同时可见的同一环段；EUVI CMAD Rev.2
related_ids: ["kb_concept_atmosphere_kink_001", "kb_mechanism_atmosphere_pendulum_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

EUVI 标定文档第 1 节列 17.1、19.5、28.4、30.4 nm 通道。与 AIA 比较先换算 nm 和 Å，再查响应；名称接近不等于两幅图追踪同一物质。已有振荡环个例用 EUVI-A 立体几何约束足点和长度。复查入口为 2010-10-16 的 AIA 171 Å，原文 §2.2 用 19:22:36 和 19:21:00 UT 的差图突出环，同时提醒背景苔藓状结构也在变亮变暗。定位可用差图，轨迹须回到原图核验。

记录航天器、成像时刻与光行时约定、观测者坐标、指向及标定版本，保留数据原单位。匹配两端足点和若干沿环特征，沿极线寻找候选，把重建曲线投回两视角，比较残差和弧长（Mm）。独立改变足点身份、配准与时间偏差，保留多个可行曲线。

若一视角遮挡、几何交会不良、结构演化快于时差或不同候选弧长相差大，只报投影距离或区间。不能先假定半圆长度再用以证明半圆场形，也不能把两个视角当两次独立振荡。
