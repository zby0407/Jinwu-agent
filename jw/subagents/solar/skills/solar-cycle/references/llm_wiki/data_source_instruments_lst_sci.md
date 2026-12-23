---
id: kb_data_source_instruments_lst_sci_001
type: data_source
title: 夸父 SCI 日冕仪：能从事件选片追到日珥还是 CME 前沿
source_type: dataset_doc
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments065 http://aso-s.pmo.ac.cn/sodc/data/lst_data_release_notes_v2.2.docx; instruments080 doi:10.1007/s11207-024-02354-3; instruments085 doi:10.3847/1538-4357/ae8d14"
confidence: medium
status: canonical
valid_range: SCIUV 1.5 事件片段与 SCIWL 在轨论文示例；不假定连续档案
related_ids: ["kb_data_source_instruments_asos_archive_001", "kb_data_source_instruments_lst_sdi_001"]
---

日冕成像仪 SCI 的 Lyα 与白光图显示的边界可以不同。Chen 等 §3.1 图 4 在 2023-06-04 同时观测，减去各自逐日最小背景后，700 nm 白光中可见日珥、空腔和前沿，121.6 nm 图中明显的是日珥。白光图合并三个偏振位置，不能把单个偏振画面、总亮度和偏振亮度相互替换。固定亮环还可能来自光路鬼像。

**有定义不等于有供应。** LST 级别说明中，SCIUV 1.5 已平移旋转配准但仍为 DN，SCIWL 辐射级用平均太阳亮度（MSB）。公开门户列 SCIUV 1.5，专用提示限定已识别爆发；通用 SCI 节拍提示仍称暂不可用。不据此断言整库离线，也不把论文中的 SCIWL 或定义的高级量当常规可下载序列。先对照快视事件目录查候选时段，再核实科学文件；这些片段没有静期分母。

**可追踪量。** 遮掉掩星盘边缘、固定亮环和异常区，在同一位置角分别标日珥顶与可辨前沿；用不同背景重做投影高度—时间曲线，记录半径标尺及缺帧。2026 年作者稿图 7–8 的 2024-10-08 个例在后段仅有 SCIUV 时固定了部分几何参数；其三维速度不是单幅图直接读数。

如果目标只跟固定环重合、换背景后消失或只在 Lyα 看见日珥，停止给出 CME 前沿速度。保留可辨日珥的天球面位移及范围，不把亮度消失等同物质停止。

核对位置：instruments063 SCIUV 1.5 专项与 LST 通用提示；instruments065 SCIUV/SCIWL 定义；instruments080 §3.1 图4；instruments085 作者稿 §3 图7–8。
