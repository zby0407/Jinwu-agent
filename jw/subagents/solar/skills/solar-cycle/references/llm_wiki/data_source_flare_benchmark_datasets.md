---
id: kb_data_source_flare_benchmark_datasets_001
type: data_source
title: 现代太阳耀斑预测公开基准数据集谱系与可比边界
source_type: literature
source_ref: "Angryk et al. 2020, Sci. Data 7, 227 (doi:10.1038/s41597-020-0548-x); Roy et al. 2025, arXiv:2508.14107; Shao et al. 2026, arXiv:2608.19195; Nagashima & Sugiura 2025, arXiv:2508.07847"
confidence: high
status: canonical
valid_range: 2010–2025年SDO时代太阳耀斑机器学习与多模态深度学习基准比较；跨数据集分数不可直接横向排名
related_ids: [kb_data_source_jw_fd_v2_001, kb_data_source_hmi_sharp_001, kb_data_source_goes_flare_catalog_001, kb_concept_flare_forecasting_sota_landscape_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

现代数据驱动太阳耀斑预测已形成四类主流公开基准数据集，分别对应不同的空间单元、观测模态与泛化检验口径。实验设计必须先声明所选基准及其协议边界，禁止跨数据集直接攀比 TSS/HSS。

## 主流基准对比

| 基准 | 时间覆盖 | 空间单元与模态 | 标签与切分特征 | 主要适用与已知陷阱 |
|---|---|---|---|---|
| **JW-FD_V2** (Shao et al. 2026) | 2011–2025（15 yr，SC24+SC25） | 3,083 AR 裁剪；HMI LoS FITS/PNG（10 档 $B_{\mathrm{th}}$）、29 维磁特征 CSV、MP4 视频 | 7 窗（1–72 h）× 4 阈值（C1+/M1+/M5+/X1+）；`seed 3970` AR 隔离 8:1:1 | 覆盖至 2025 年且含官方四模型基线（Swin-B $\ge$M1.0 24 h TSS 0.6960）；仅 LoS、$|\mathrm{lon}|\le 60^\circ$，需区分 AR 隔离与时间外推 |
| **SWAN-SF** (Angryk et al. 2020; Ahmadzadeh et al. 2021) | 2010–2018（SC24） | 4,075 HARP 多变量时间序列（MVTS），24 个 SHARP 物理参数（12 h 观测窗） | 24 h 预报窗；5 个按时间连续分段（Partition 1–5）防泄漏 | 表格时序方法标准基准；**关键陷阱**：SWAN-SF 原始标签携带旧 GOES 0.7 标度因子（相对 GOES-R 真实通量中位比 1.445），直接与 SC25 GOES-R 标签混用会把 SC24 M1.0 等效抬高至约 M1.4，伪造跨周期基率漂移（`doi:10.22541/essoar.15010619/v2`） |
| **SuryaBench** (Roy et al. 2025, `arXiv:2508.14107`) | 2010-05 至 2024-07 | **全日面** SDO 13 通道（8 AIA EUV + 5 HMI 磁/连续谱），原生 $4096\times 4096$ 经滚转/退化校正 | 小时级滚动窗全日面 $\ge$M/X 等级及累计强度，含多任务统一切分 | 面向太阳物理基础模型（如 Surya 1.0/2.0）的全日面多仪器基准；全日面任务难度与活动区裁剪任务不可直接换算 |
| **FlareBench / SDOBenchmark** (Nagashima & Sugiura 2025 `arXiv:2508.07847`; Space Weather 2026 `10.1029/2026sw005010`) | 覆盖完整太阳活动周（约 11 yr） | 多波段 SDO 图像序列（HMI + AIA 多通道，活动区或全日面） | 24 h 等多时效二元/多分类 | 适用于长程时空状态空间模型（Deep SWM）与多波段 ViT/Transformer 基准对比 |

## 跨数据集不可比清单

在任何实验报告或综述中，下列差异均导致 TSS/HSS/PR-AUC **不可直接横向比较**：

1. **空间单元差异**：全日面滚动窗（如 SuryaBench、NOAA SWPC 预报）vs. 活动区裁剪（JW-FD_V2、SWAN-SF、SDOBenchmark）。
2. **切分口径差异**：活动区隔离跨全时段（JW-FD_V2 `seed 3970`）vs. 严格时间向前（SC24 训练→SC25 测试）vs. 随机逐行切分（泄漏可虚增 TSS 0.20–0.30）。
3. **GOES 标度差异**：GOES 1–15 历史 0.7 科学标度与 GOES-R 真实通量未统一时，M1.0+ 正例率会系统偏移（如 SC24 窗口正例率 3.7% vs. 5.0%）。
4. **观测模态差异**：单帧 LoS 磁图 vs. 矢量磁场 SHARP vs. HMI+AIA 多波段图像序列 vs. 融入 GOES XRS 实时通量与历史耀斑记录。
