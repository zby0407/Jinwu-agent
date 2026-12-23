---
id: kb_data_source_methods_geometry_001
type: data_source
title: "SunPy 配准练习：同日 AIA 与 HMI 样例并非同一时空面"
source_type: dataset_doc
source_ref: "methods310 https://docs.sunpy.org/en/stable/reference/data.html 8.0.1 AIA_171_IMAGE、HMI_LOS_IMAGE; methods311 https://docs.sunpy.org/en/stable/generated/api/sunpy.coordinates.frames.Helioprojective.html 8.0.2 Helioprojective frame / make_3d; methods309 https://docs.sunpy.org/en/stable/generated/api/sunpy.physics.differential_rotation.differential_rotate.html 8.0.1 observer/time、Warning"
confidence: medium
status: canonical
valid_range: "SunPy 8.0.x 样例和日心投影坐标；低分辨率流程测试"
related_ids: ["kb_experiment_paradigm_methods_registration_001", "kb_data_source_methods_aia_prep_001", "kb_concept_solar_atmosphere_sdo_channels_001", "kb_concept_instruments_hpc_geometry_001"]
---

样例 AIA_171_IMAGE 对应 AIA20110607_063302_0171_lowres.fits，HMI_LOS_IMAGE 对应 HMI20110607_063211_los_lowres.fits。文件名标时相差 51 秒；以实际头和曝光定义核中点，不能当同步高分辨原片估计仪器绝对精度。

Helioprojective 的 Tx、Ty 是相对观测者的角坐标，二维像素缺视线距离。make_3d 默认把盘内点放到日面，盘外距离未定。differential_rotate 同时处理差旋与新观测者，用 time 参数默认按地球位置；文档标为实验性。

先用同一日面点做像素到世界坐标再返回的闭环，检查角秒、行列、时间和观测者。再换假定高度重投影盘边结构。若位移和所谓磁足点偏移相当，报高度依赖。闭环无误只是内部几何一致，不能证明 171 Å 环和光球磁通共址。
