---
id: kb_experiment_paradigm_instruments_aia_spike_001
type: experiment_paradigm
title: AIA 去尖峰是否一起抹掉了紧致太阳增亮？
source_type: literature
source_ref: "instruments110 https://aiapy.readthedocs.io/en/stable/preparing_data.html https://aiapy.readthedocs.io/en/stable/generated/gallery/replace_hot_pixels.html Preparing（0.12.1）步骤1–6与 Note；Re-spiking 例; instruments133（限摘要） doi:10.1007/s11207-021-01929-8 摘要，2017-02-28 171 Å; instruments147（限摘要） doi:10.1088/0004-637X/766/2/127 摘要，2011-02-16 核心"
confidence: medium
status: canonical
valid_range: 有一级图与匹配尖峰段的 AIA 序列；检验检测完整性而非判定能量释放机制
related_ids: ["kb_data_source_instruments_aia_grid_001", "kb_experiment_paradigm_instruments_psf_match_001"]
---

去除宇宙线等粒子信号的去尖峰处理（despiking）也可能影响日冕亮点。先核实成像仪和处理级别：以 AIA 为例，自动去尖峰会用插值替换候选像素。2017-02-28 的三小时 171 Å 样本中，论文用同一探测器像素连续三帧被标记寻找受影响的太阳结构。该选择偏爱相对静止、持续较久的源；连续三帧不是所有太阳增亮的定义，也不是可移植的误删率。

1. 按观测日留出验证段。保存 LVL_NUM、NSPIKES，取同一记录的尖峰段核对坐标与数目。基线用档案一级图；对照在探测器网格恢复原值后再走相同的几何与曝光流程。未取得尖峰段的帧单列，不能放进“无尖峰”组。
2. 用独立邻近通道、前后帧形态和运动轨迹盲判候选，结合真实核区可能小于分辨尺度这一限制，允许“不确定”。两支检测结果取并集，另留随机空区核查粒子误报；按事件而非像素配对。
3. 报峰值衰减、孔径积分差、漏检与恢复后的误报，按日重抽。若恢复收益仅来自孤立单帧、饱和邻域或无对照的像素，不支持放宽整套筛选；两支都漏掉的事件不能靠这个并集估计。
