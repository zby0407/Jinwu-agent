---
id: kb_experiment_paradigm_instruments_sfmm_cloud_screen_001
type: experiment_paradigm
title: 全盘 Hα 云遮筛选能否跨日期保留真实太阳结构？
source_type: literature
source_ref: "instruments007（限摘要） doi:10.1007/s10509-026-04566-4; instruments005 doi:10.61977/ati2024020; instruments004 doi:10.1016/j.asr.2019.10.035"
confidence: medium
status: canonical
valid_range: SFMM 全盘 Hα 质量筛选；不把云类标签当成磁测精度或无活动标志
related_ids: ["kb_experiment_paradigm_instruments_ha_standardization_001", "kb_data_source_instruments_sfmm_modes_001", "kb_data_source_instruments_vbi_bursts_001"]
---

云遮分类能减少坏帧，但若把暗条或大面积亮区误判为云，就会改变留下的样本。2026 年 SFMM 分类论文摘要报告 4350 份数据、五折交叉验证，Macro-F1 为 0.9782。摘要不能确认同一连续观测段是否跨折，也不能证明其它相机可达到同样结果。SFMM 控制系统论文摘要描述连续自动工作，帧数不应当作独立天气过程数。

复核方案：取整日时序及缺口，沿用原标签定义前先核类别边界；另由两人盲审云层、太阳结构、曝光异常，争议帧保留。以盘内背景不均匀度加相邻帧亮度波动为简单基线，阈值仅在训练日选择。模型与基线共用整日留出，另将连日同一云系归组；按季节、近边缘结构和活动水平分层。

除宏平均 F1，报无云误删率、重云漏过率、暗条或亮区可用时长损失与最长人为缺口，按日重抽。用几何校正前后同一帧检查背景处理是否改变结论（怀柔标准化论文摘要仅作处理对照，不是 SFMM 训练集）。若总分提升却集中删除目标结构，否决自动剔除，只保留质量标记；未观测时段不可算入无云负例。
