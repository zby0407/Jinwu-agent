---
id: kb_data_source_instruments_lst_sdi_001
type: data_source
title: 夸父 LST/SDI 的 Lyα 图：1.2、v02 与辐射定标有何不同
source_type: dataset_doc
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx; instruments080 doi:10.1007/s11207-024-02354-3; instruments081 doi:10.1088/1674-4527/ada425; instruments082（限摘要） doi:10.1007/s11207-024-02407-7"
confidence: medium
status: canonical
valid_range: SDI 常规和爆发图；LST Release Notes v2.2 至 2026-01
related_ids: ["kb_data_source_instruments_asos_archive_001", "kb_experiment_paradigm_instruments_sdi_ringing_001", "kb_data_source_instruments_lst_sci_001"]
---

对夸父一号莱曼阿尔法太阳望远镜（LST）的日面成像仪 SDI，先把处理级、生产版次和观测模式分三列。Lyα 通带图不是分辨谱线，像素总计数既不是线心强度，也不是太阳辐照度。

- **级别。** 按发布说明 SDI Definitions，1.0 已作暗场、平场和高低增益合成，异常像素有标记；1.2 由 1.0 经 SPIBOA 图像恢复并校正异常像素，两者仍为 DN。1.5 侧重配准和北向朝上。2.0 与 2.5 分别在 1.0 和 1.5 基础上作辐射标定，单位 erg s⁻¹ cm⁻² sr⁻¹。要确认辅助背景和辐射系数是否已用，不得再乘一次。
- **版次。** 2023-10 曾更新含 CROTA2 在内的图头；2025-01 发布 1.2；2026-01 说明以改进平场重制 1.0 和 1.2，文件名标 v02，同步更新辐射标定系数与软件。锁定 FITS、背景、Radcalib 和处理程序，不能把老图配新系数后直接接成长序列。
- **时间。** 在轨论文 §3.2 写过局部爆发节拍 6 秒；门户提示常规 60 秒、Burst-1024 为 4 秒、Burst-4608 为 10 秒。两套说明不能替代逐帧时间和有效视场核查。

在同一静区重算版本切换前后的中位亮度和日心距趋势，再对同一次事件做配对差分。若突变只跟着版次走，先查平场及响应漂移。不同仪器 Lyα 比较研究的摘要还显示相对变化相似不保证过量通量一致；不能把其最大差异指定为 SDI 固定误差。

核对位置：instruments063 SDI 模式提示；instruments065 2023-10、2025-01、2026-01 和 SDI 定义；instruments080 §3.2、§4.3；instruments081 §5.2；instruments082 摘要。
