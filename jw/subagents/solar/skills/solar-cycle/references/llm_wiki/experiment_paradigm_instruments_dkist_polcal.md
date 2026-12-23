---
id: kb_experiment_paradigm_instruments_dkist_polcal_001
type: experiment_paradigm
title: DKIST 偏振随时间转动，怎样排除望远镜响应与坐标错误？
source_type: literature
source_ref: "instruments018 doi:10.1007/s11207-022-02101-6; instruments031 https://nso.atlassian.net/wiki/spaces/DDCHD/pages/3481272321/ViSP+Data+Set+Caveats; instruments027 https://docs.dkist.nso.edu/projects/data-products/en/stable/level_one.html; instruments015（限摘要） doi:10.1364/AO.39.001637"
confidence: medium
status: canonical
valid_range: 带独立标定记录的 DKIST 偏振序列；ViSP 历史版本另查，不能跨仪器借用矩阵
related_ids: ["kb_concept_instruments_stokes_budget_001", "kb_mechanism_instruments_seeing_crosstalk_001", "kb_data_source_instruments_visp_raster_001"]
---

把探测器解调、望远镜偏振响应、天球到太阳参考轴的旋转分开。理想解调矩阵的效率（2000 年 Appl. Opt. 摘要）并不检查最后两项。Harrington 等（2023，摘要、§1）建立随方位和高度变化的系统模型，用 Cryo-NIRSP 光路作端到端校准，并比较太阳光与灯源；这是特定光路的检验，并非每组科学曝光的误差证书。

台站 ViSP Caveats 的 Polarization Coordinate Frame 明确：2023 年 4 月前分发的 L1 曾遗漏 P 角并转错方向，造成时变偏振参考系；修订产品已改。判据是分发版本而非太阳观测日期，不能给新版再做一次旧版补偿。Residual Crosstalk Corrections 中以连续谱近似无偏振估残余泄漏的前提在盘心附近更可信，不可照搬至临边。

重放时查《Level 1 Data》Extras 的解调矩阵与 PCAS，缺失先辨是否仅强度模式。按独立标定日和方位高度区块留出，比较静态响应与随指向响应，再单独切换参考轴处理；已知输入态检验 Q、U 方位残差与 I 泄漏，低线偏振处直接比较 Q、U 而非方位角。若残差跟指向走或版本切换后反转，不接受太阳磁方位变化解释。只见最终图时不逆造调制状态。
