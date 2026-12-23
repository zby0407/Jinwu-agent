---
id: kb_concept_instruments_ion_density_001
type: concept
title: IRIS 过渡区密度：O IV、S IV 与 Si IV 不能互换
source_type: literature
source_ref: "instruments101（限摘要） doi:10.1017/CBO9780511585968.006 第5章 pp.119–163 章摘要; instruments131（限摘要） doi:10.1051/0004-6361/201628965 摘要，2015-06-22 耀斑与活动区; instruments155（限摘要） doi:10.1088/2041-8205/780/1/L12 摘要，Maxwell 与 κ 分布; instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准"
confidence: medium
status: canonical
valid_range: 约 1400 Å 谱窗可用且存在可约束线对；密度为模型条件下的推断
related_ids: ["kb_concept_instruments_si_ratio_001", "kb_concept_instruments_response_001"]
---

同离子的两线相对布居对电子数密度响应不同，可用理论线比曲线诊断。Polito 等在活动区与 2015-06-22 耀斑的分析中指出，S IV 可探到比 O IV 更高的密度范围。Dudík 等的计算则表明电子分布改变可移动贡献函数，Si IV 与 O IV 甚至不由同一区域主导。亮 Si IV 配弱 O IV 不是一个无条件的高密度标尺。

先列实际覆盖的同离子弱线对、背景和可能混叠；按同一谱响应拟合，强度误差包括共享背景的协方差。给定原子库、温度和电子分布，画理论比值对密度曲线，将测量区间而非中心点投回曲线。平坦端仅报可辨上下限，分母未检出时用上限传播而非补零。

若 O IV 进入平台而 S IV 仍有斜率，优先检验后者；若两者有效区间不相交，重做混线、密度依赖离化平衡与非 Maxwell 分布敏感性，不把两数加权成单一等密度层。
