---
id: kb_experiment_paradigm_interior_velocity_001
type: experiment_paradigm
title: "跟踪法的盲点：闭合磁通能否验证 DAVE4VM 速度"
source_type: literature
source_ref: "interior041 arXiv:0803.3472v2 摘要 doi:10.1086/589434; interior042 arXiv:0710.0546v1 式2–3、摘要; interior040 arXiv:1201.2451v4 摘要 doi:10.1088/0004-637X/765/2/98"
confidence: medium
status: canonical
valid_range: "有磁场和速度真值的三维 MHD 切片；实测仅作外部一致性检验"
related_ids: ["kb_mechanism_interior_transport_001", "kb_experiment_paradigm_interior_zero_001"]
---

在独立模拟时段构造双向剪切、横场上穿与等 Bz 轮廓附近运动样本。先做纯平移的方向与单位测试，再匹配实测像元、点扩散和帧差。若切片没有同步速度真值，不宣称做了速度准确度检验。

训练段定仿射窗口与时间步；留出完整时段或独立模拟。比较零流、仅法向场的 DAVE 与加入横场的 DAVE4VM。分别评分 ∂ₜBz 残差、F 的方向与幅值、垂直于磁场的速度误差；另列弱场和 PIL，保留失败像素比例。

加入不改变散度的输运扰动检查不可见分量。若感应残差变小而真实输运并未改善，拒绝“速度更准”。Schuck 在 ANMHD 上的结果不能当作 HMI 实测能量或螺度误差条。
