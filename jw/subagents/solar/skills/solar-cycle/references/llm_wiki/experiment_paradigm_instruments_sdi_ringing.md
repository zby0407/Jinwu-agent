---
id: kb_experiment_paradigm_instruments_sdi_ringing_001
type: experiment_paradigm
title: SDI 强耀斑旁的暗带：真实暗化还是反卷积振铃
source_type: literature
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx; instruments080 doi:10.1007/s11207-024-02354-3; instruments081 doi:10.1088/1674-4527/ada425"
confidence: medium
status: canonical
valid_range: 同一曝光的 SDI 1.0 与 1.2 配对；限一致生产版和可用背景
related_ids: ["kb_data_source_instruments_lst_sdi_001", "kb_data_source_instruments_lst_wst_001"]
---

一个强亮核旁出现暗沟时，先问点扩散函数（PSF）恢复会不会制造它。SPIBOA 从观测样本估计成像系统的模糊，再反卷积；缺失的高频信息与不准确的 PSF 会使锐边附近发生过冲、下冲。方法论文 §5.2 图 10 用 2024-05-08 强亮区示范振铃，且说明平均 PSF 未充分描述视场与时间差异。该图不是每条暗带均为伪影的证明。

1. 以同版次、同模式、同曝光和同视场的 1.0/1.2 为一对，保留 1.0 异常标志。先从 1.0 或独立时段定亮核位置及径向剖面，不按 1.2 最深暗点选样。把整个耀斑留出，并按日心距、饱和程度分层；地影过渡和条纹污染单列。
2. 基线是对齐后未反卷积的 1.0。给静区注入仅有正亮核的模拟场景，另造带已知暗沟的替代场景；用可核 PSF 范围和噪声正向成像，再走同一恢复流程。拿不到原算法时只称模拟敏感性，不冒充官方 1.2 重制。
3. 在固定误检率下报暗沟回收率、距亮边偏移、最深相对亏损和持续时长，按事件重抽。将恢复图重新卷积到观测条件检查残差。若无暗沟注入也复现该尺度暗槽，且实测暗槽紧随亮度梯度、对 PSF 强敏感，撤回真实暗化主张。

未恢复图里肉眼看不见不构成单独反证；须先证明该尺度有检出能力。1.0 与 1.2 共用光子，不是两次独立确认。

核对位置：instruments063 SDI 选项；instruments065 2023-06、2025-01 及 SDI 定义；instruments080 §3.2；instruments081 §5.2 图10。
