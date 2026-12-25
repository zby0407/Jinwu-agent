---
id: kb_mechanism_cme_propagation_001
type: mechanism
title: CME 三维重建、侧翼几何与阻力传播
source_type: literature
source_ref: "T11 doi:10.1007/978-1-4419-8789-1; P48 doi:10.12942/lrsp-2012-3; P49 doi:10.1007/s11207-012-0035-4; GCS https://ntrs.nasa.gov/citations/20220014722; DBM https://oh.geof.unizg.hr/DBM/docs/DBM.pdf; S27 https://cdaw.gsfc.nasa.gov/CME_list/catalog_description.htm; S29 https://ccmc.gsfc.nasa.gov/DONKI/guide/data-reference/"
confidence: medium
status: canonical
valid_range: 日冕仪多视角几何和行星际简化模型；非激波自洽求解
related_ids: [kb_mechanism_cme_eruption_001, kb_concept_cme_impact_001, kb_data_source_cme_catalogs_001, kb_experiment_paradigm_cme_arrival_001, kb_mechanism_coronal_hole_wind_001]
---

日冕仪白光给出电子散射的视线投影。LASCO 天平面速度不是径向速度；朝向观测者的宽事件尤其退化。先分清跟踪的是抛射物前沿还是外层激波。不要用一个未注明几何的投影修正同时替换两者。

建议以同一时段、同一前沿的 SOHO 与 STEREO 图像做 GCS 壳层前向拟合：记录观测者位置、坐标系、轴经纬度、倾角、半角、纵横比和顶点高度序列，投影回各视角检查残差。从同一解族的高度差估初速；扰动边缘选点和视角，保留方向、宽度、速度的联合范围。单视角全晕只给多解场景，不能把环宽 360° 当真实开角。

简化对照：在给定起算半径外，取 dr/dt=v，dv/dt=−γ(v−w)|v−w|，γ 为正且单位为逆长度，w 是同期背景风。快者减速、慢者加速；v=w 应退化为匀速。先用方向与半宽筛选地球是否在锥内，再按假定前沿形状求地球射线交点；不能把顶点到时当侧翼到时。分别改变几何和风速检查偏差来源。若追赶并合、明显偏转或仍强驱动，单体恒参近似可能失效，另组检验。
