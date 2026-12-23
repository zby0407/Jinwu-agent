---
id: kb_data_source_instruments_vbi_bursts_001
type: data_source
title: DKIST VBI 的 Level 1 是短曝光帧还是斑点重建图？
source_type: dataset_doc
source_ref: "instruments029 https://nso.atlassian.net/wiki/spaces/DDCHD/pages/4321705997/New+VBI+Level+1+data+products; instruments019 doi:10.1007/s11207-021-01881-7; instruments027 https://docs.dkist.nso.edu/projects/data-products/en/stable/level_one.html"
confidence: medium
status: canonical
valid_range: VBI 历史重建产品与 DKIST Cycle 4 起的分级说明；不按级别号跨台等同
related_ids: ["kb_data_source_instruments_nvst_levels_001", "kb_concept_instruments_ao_field_001", "kb_experiment_paradigm_instruments_speckle_validation_001", "kb_data_source_instruments_dkist_dataset_001"]
---

VBI 是可见宽带成像仪，设计中把自适应光学与事后复原结合（Wöger 等 2021，摘要）。但“设计用于高分辨”不等于每个已标定的 FITS 都做过复原。先辨处理阶段，再比较亮点的尺寸或寿命。

DKIST Help Desk《New VBI Level 1 data products》的 VBI Level 1 与 VBI Level 1.5 两节说明：自观测 Cycle 4 起，新 L1 保存经暗场、太阳增益和坏像元校正的单张短曝光，仍受视宁度影响；L1.5 合并短曝光组做斑点重建。旧档案曾把已重建产品称作 L1，改称不表示重算。按该文旧档案问答核 VBIPROCD、曝光组及空间步位，不依据文件日期猜级别。快视影片可在一个位置内先平均，再把不同位置拼成大图，不是原始瞬时日面。

查 Dataset Extras 中相应步位的坏像元图、暗场和增益；光阑遮住的边角可仍暗且未列坏点，应另作无覆盖掩膜。用同曝光组重叠区域比未重建平均图与重建图的对比度、位置漂移和结构复现率，保留各自时间支持区间。若重建尚未提供或组号不明，不把空缺当作太阳结构消失，也不从快视影片做定量测光。
