---
id: kb_data_source_instruments_lst_wst_001
type: data_source
title: 夸父 LST/WST：360 nm 增亮能否判定白光辐射来源
source_type: dataset_doc
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx; instruments080 doi:10.1007/s11207-024-02354-3; instruments083 doi:10.1007/s11207-024-02251-9; instruments084 doi:10.3847/2041-8213/ad27ca"
confidence: medium
status: canonical
valid_range: WST 360±2 nm；盘面亮核和日缘外环分开，2025-03 起另核 1.2
related_ids: ["kb_data_source_instruments_asos_archive_001", "kb_experiment_paradigm_instruments_wst_completeness_001", "kb_data_source_instruments_lst_sdi_001"]
---

白光太阳望远镜 WST 在巴耳末边短波侧的窄通带成像，不是可见光全谱或总辐射计。对同一通带，盘面背景上的相对增亮和日缘外接近暗背景的净发射不是同一个量；后者若除以接近零的事前背景，百分比会失真。

**怎样取数。** 门户给常规 4608 模式名义间隔 120 秒，爆发 1024 为 1–2 秒、4608 为 5 秒。读出目标是否在子窗内、滤片、曝光、实际时间和异常像元。1.0 暗平场订正后仍是 DN，2025-03 发布的 1.2 是 PSF 恢复，说明定义段仍提示非例行生产，须查具体库存。1.5 是空间配准，不是辐射单位；用相应 Radcalib 核对 2.0 或北向配准的 2.5。Chen 等 §4.3 表 1 与图 15 给出不同滤片及响应随时间变化，不能把早期系数当常数。

**能解释到哪一步。** 两个 X 级事件研究 §§3–4 中，2023-03-03 盘内 X2.1 的亮带在脉冲期增强，2023-08-07 日缘外 X1.5 的环主要见于晚衰减期。作者分别讨论束流加热、冷却和散射等途径。位置与时序是观测约束，不是仅凭 360 nm 对辐射机制的唯一鉴别。

下一步把盘内同区事前归一化增亮、日缘外扣天空背景的绝对增量分开报告，扰动配准和杂散光背景，比较脉冲期与晚期完整覆盖的样本。若峰时随抽帧显著变化或环随日缘散射轮廓移动，先撤回相位及机制归因。

核对位置：instruments063 WST 模式提示；instruments065 2025-03 及 WST 定义；instruments080 §4.3 表1、图15；instruments083 §2；instruments084 §§3.1–4。
