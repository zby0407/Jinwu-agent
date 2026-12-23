---
id: kb_experiment_paradigm_instruments_ha_standardization_001
type: experiment_paradigm
title: 全日面 Hα 标准化会不会抹去大尺度暗结构？
source_type: literature
source_ref: "instruments004 doi:10.1016/j.asr.2019.10.035; instruments001 doi:10.1088/1009-9271/7/2/12"
confidence: medium
status: canonical
valid_range: SMCT、SMAT 有原始全盘帧与处理记录的重放设计；非绝对测光
related_ids: ["kb_data_source_instruments_huairou_full_disk_001", "kb_experiment_paradigm_instruments_sfmm_cloud_screen_001", "kb_experiment_paradigm_instruments_speckle_validation_001"]
---

把“摆正太阳”和“消除背景”分开验证。Liu 等（2020，摘要与开放稿 §2）以强度直方图估日边、计算盘心和半径、校正形变，在 1024 × 1024 网格上统一半径至 500 像素，再用中值滤波处理大尺度强度变化。输出半径是重采样约定，不是光学分辨率。Zhang 等（2007，§2）给出的 SMAT 双路结构也不能为色球亮度提供绝对零点。

建议在原生强度图上保留未处理副本，分别注入位置和宽度已知的弧形暗带及平滑背景梯度。对同一输入比较仅几何校正、几何加亮度归一化两支，另设无注入对照。用不参与拟合的日边弧段估盘心与半径残差；将注入掩膜随几何变换传播，比较局部对比度保留率、面积偏差与空白区伪检出。

按日期整组留出，分早晚仪器、盘心距、云遮挡程度报告，缺日边或饱和区单列。若几何稳定而宽暗带系统减弱，就否决“标准化前后可直接比较暗带面积”的假设，不把消失解释成太阳演化。合成注入只检验处理损失；真实暗条仍需同线位独立标注。
