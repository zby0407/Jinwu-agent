---
id: kb_experiment_paradigm_instruments_wst_completeness_001
type: experiment_paradigm
title: WST 白光检出率：耀斑等级依赖能否排除节拍与触发选择
source_type: literature
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx; instruments069 doi:10.1007/s11207-024-02313-y; instruments083 doi:10.1007/s11207-024-02251-9; instruments084 doi:10.3847/2041-8213/ad27ca"
confidence: medium
status: canonical
valid_range: 360 nm 盘面事件；独立母样本和可核视场覆盖为前提
related_ids: ["kb_data_source_instruments_lst_wst_001", "kb_data_source_instruments_asos_archive_001"]
---

Jing 等摘要在 2022-10 至 2023-05 的 205 场大耀斑中辨认出 49 场 360 nm 白光耀斑，另取其中 39 场研究性质。49/205 是该母样本的检出比，39 不是全样本阳性数。论文 §2 说明采用 2.5 级，爆发模式当时仍在测试，多数事件间隔两分钟；早于门户起点的部分不能假定公众已能重取。C2.3 单例图 3 也显示，等级下限不等于物理发光门槛。

**问题。** 强耀斑更常检出，是否只是弱、短事件更容易卡在两帧之间？以下为新检验，不是对旧比例的复算。

1. 由不依赖 WST 亮度的耀斑表建母集，逐场核实位置、背景、地影、模式转换与峰前后覆盖。盘外环分开；缺口和子窗外记未知。按活动区及观测年月分开调参与留出集，同一事件所有重采样留在一组。
2. 用非耀斑时段与同日心距对照确定连通面积、亮度和持续性阈值，约束单位观测时间误报数。以常规采样作基线；把高速序列按多个起始相位降至共同节拍，并在有效静区注入不同幅度与持续时间的亮核，测回收率。高速窗口本身经选择，不充当无偏母集。
3. 报各等级可评估数、检出率、未知占比和按活动区重抽的差值区间。若在匹配节拍、背景和覆盖后梯度消失，不能宣称等级决定发光；若弱短信号几乎无法注入回收，则只报检出下限，不把未检出解释为无辐射。

核对位置：instruments063 WST 模式及起始日期；instruments065 WST 定义；instruments069 §3.3 图3；instruments083 摘要、§2；instruments084 §3.2。
