---
id: kb_data_source_methods_gbm_001
type: data_source
title: "Fermi/GBM 太阳硬 X 射线脉动分析先取哪种计数文件"
source_type: dataset_doc
source_ref: "methods315 https://fermi.gsfc.nasa.gov/ssc/data/access/gbm/gbm_data_products.html Burst / Daily files / continuous TTE; methods136 arXiv:1505.03252v1 摘要; methods130 arXiv:1410.8162v1 摘要"
confidence: medium
status: canonical
valid_range: "FSSC 日文件、触发文件及连续 TTE；仅讨论计时与分箱"
related_ids: ["kb_concept_methods_window_001", "kb_hypothesis_template_methods_qpp_case_001", "kb_concept_methods_alias_001"]
---

CTIME 和 CSPEC 都是按时间与能道分箱的计数谱。FSSC 日文件说明列出默认 8 道、0.256 秒和 128 道、4.096 秒两种取舍，飞行设置可改，触发附近也可能换步长。TTE 记录逐事例时间与能道，不是已扣背景的太阳光变。

按探测器、日期和文件版号核实际时间边界、能道映射、活时间、有效区间及触发切换。连续 TTE 于 2012 年 11 月进入全轨道采集模式，不代表每段都有完整下传。日文件与触发文件重叠只能取一份；缺口不能补成零计数。

对同一受照探测器把 TTE 重分到原文件的真实时间格和共同能段，比计数及有效曝光后的率。若候选脉动只在切换分箱时出现，或背向探测器也同步出现，先查采样和背景。没有响应与方向分析不能称光子通量或源位置。
