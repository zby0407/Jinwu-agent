---
id: kb_data_source_instruments_sfmm_modes_001
type: data_source
title: 子午工程 SFMM 的四条谱线等于四张同步磁图吗？
source_type: dataset_doc
source_ref: "instruments030 http://www.nao.cas.cn/news/ky/202310/t20231024_6895557.html; instruments005 doi:10.61977/ati2024020; instruments006（限摘要） doi:10.12737/stp-113202514"
confidence: medium
status: canonical
valid_range: 赣榆 SFMM 建设与早期测试文献；不能替代实际观测模式表或跨站标定
related_ids: ["kb_data_source_instruments_huairou_full_disk_001", "kb_experiment_paradigm_instruments_sfmm_cloud_screen_001", "kb_concept_instruments_stokes_budget_001"]
---

先区分研制团队与观测地。国家天文台 2023-10-23 技术说明第1–3段及安装地题注把怀柔团队的滤光磁像仪研制与江苏赣榆站的安装联系起来。子午工程二期全日面矢量磁像仪 SFMM 不是怀柔 SMAT 文件名的新版别称。

两套终端涉及 Fe I 5324.19 Å、Hβ 4861.34 Å、Hα 6562.8 Å 和 Ca II 8542.1 Å。液晶调谐改变的是换波长耗时，不会消除积分和偏振采样时间。控制系统论文（2024，摘要、§1）报告测试中光球矢量场与速度场可在 15 分钟内获取，色球纵场与速度场用时不足 180 秒。不能据此假定每线都有完整 Stokes、四线同刻，或给缺帧补固定步长。归档须逐终端列线位、采样顺序、时间窗、场分量、单位和质量掩膜。

赣榆首批与 WSO 的比较（Demidov 等 2025，摘要）中，全范围相关系数约 0.70，限制至 |B|≤10 G 时约 0.57。截断取值范围也会改变相关性，不能单凭下降指认弱场失灵。应在共同时间与空间响应下，分强弱场比较有符号残差、重复观测噪声与双轴误差回归，并用同一噪声模型模拟截断效应。摘要不足以确定可迁移的换算系数。
