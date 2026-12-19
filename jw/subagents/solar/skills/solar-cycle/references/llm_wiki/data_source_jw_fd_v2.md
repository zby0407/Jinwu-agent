---
id: kb_data_source_jw_fd_v2_001
type: data_source
title: JW-FD_V2 十五年多模态太阳耀斑预测数据集与官方基线
source_type: dataset_doc
source_ref: "Shao et al. 2026, Universe 12(9), 281, doi:10.3390/universe12090281, arXiv:2608.19195; https://doi.org/10.57760/sciencedb.019mg"
confidence: high
status: canonical
valid_range: 2011-01-01至2025-12-31（SC24衰减至SC25极大期）SDO/HMI LoS活动区耀斑预测；仅覆盖|longitude|<=60°且无矢量磁场/AIA通道
related_ids: [kb_data_source_hmi_sharp_001, kb_data_source_goes_flare_catalog_001, kb_data_source_noaa_solar_region_summary_001, kb_data_source_flare_benchmark_datasets_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

JW-FD_V2（JinWu-Flare Dataset Version 2）是覆盖 2011-01-01 至 2025-12-31（15 年）的活动区级多模态太阳耀斑预测基准数据集，由 SDO/HMI 视线向（LoS）磁图、NOAA/SWPC SRS 报告与 NOAA GOES XRA 耀斑事件表时空配准构建（开源管线：`https://github.com/Xiaoxuan-1/JW-FD`）。

## 数据规模与模态构成

- **规模**：3,083 个独立 NOAA 活动区，2,003,969 帧时空配准的 600×600 像素磁图裁剪，关联 18,986 条 NOAA XRA 耀斑记录。
- **四种对齐模态**：
  - `FITS`：高斯单位 LoS 磁图（`fits_600/{ARnum}/`）；
  - `PNG`：8-bit 灰度图，提供 10 档磁饱和截断阈值 $B_{\mathrm{th}} \in [200, 2000]\text{ G}$（步长 200 G），官方折中工作点为 **$B_{\mathrm{th}} = 800\text{ G}$**；
  - `CSV`：每样本 66 维记录，含 **29 维磁特征**（7 维梯度统计、13 维磁中性线几何/曲率/弯曲能、5 维小波能量 L1–L5、4 维正/负/净/总无符号磁通）、28 个二元耀斑标签（7 预报窗：1/3/6/12/24/48/72 h × 4 阈值：$\ge$C1.0、$\ge$M1.0、$\ge$M5.0、$\ge$X1.0）、7 个最强等级标签与 2 个文件元数据；
  - `MP4`：3,083 个活动区演化视频（原始约 12 min cadence，60 fps 回放压缩；仅作为时序样本，非高频视频流）。
- **标签窗口**：严格爆发前窗口 $\mathrm{Begin} - h \le t < \mathrm{Begin}$。

## 官方切分与四模型 24 h 强基线（Seed 3970，$B_{\mathrm{th}} = 800\text{ G}$）

官方采用活动区级分层拒绝采样切分（`seed 3970`，8:1:1）：训练集 2,469 AR（1,604,907 帧）、验证集 307 AR（202,019 帧）、测试集 307 AR（197,043 帧），确保单活动区不跨分区且验证/测试集稀有 M/X 级正例比例匹配（24 h 测试集正帧：$\ge$C1.0 47,676、$\ge$M1.0 11,113、$\ge$M5.0 1,946、$\ge$X1.0 850）。

原论文 Table 9 在验证集选最大 TSS 阈值、测试集保持自然基率下报告了四类基准模型（SVM 用 29 维磁特征；ResNet-152、ViT-B/16、Swin-B 用 PNG 裁剪）：

| 任务（24 h） | SVM (TSS / ROC / PR) | ResNet-152 (TSS / ROC / PR) | ViT-B/16 (TSS / ROC / PR) | Swin-B (TSS / ROC / PR) |
|---|---|---|---|---|
| $\ge$C1.0 | 0.4859 / 0.8166 / 0.5010 | 0.5243 / 0.8436 / 0.6208 | **0.5513** / **0.8601** / **0.6236** | 0.5442 / 0.8573 / 0.6205 |
| $\ge$M1.0 | 0.6125 / 0.8757 / 0.2981 | 0.6611 / 0.9127 / **0.3923** | 0.6801 / 0.9159 / 0.3428 | **0.6960** / **0.9178** / 0.3758 |
| $\ge$M5.0 | 0.6545 / 0.8735 / 0.0390 | 0.7231 / 0.9250 / 0.0771 | 0.7494 / 0.9201 / 0.0590 | **0.7690** / **0.9501** / **0.1153** |
| $\ge$X1.0 | 0.5504 / 0.8425 / 0.0117 | 0.8137 / 0.9460 / 0.0322 | 0.8129 / 0.9548 / **0.0499** | **0.8426** / **0.9575** / 0.0434 |

$B_{\mathrm{th}}$ 消融（Table 8，Swin-B 固定 0.5 阈值）表明：$\ge$C1.0 对 $B_{\mathrm{th}}$ 几乎不敏感；$\ge$M1.0 在 $B_{\mathrm{th}}=1600\text{–}2000\text{ G}$ 时 ROC-AUC 可达 0.9248–0.9256、PR-AUC 达 0.4250，而 $B_{\mathrm{th}}=800\text{ G}$ 仅是跨任务折中点而非单任务最优。

## 关键限制与使用边界

- **仅含 LoS 磁图**：未包含 SHARP 矢量磁场参数、AIA 极紫外通道或几何投影/径向场校正；存在临边缩短与视角依赖，$|\mathrm{longitude}| \le 60^\circ$ 过滤排除高纬与临边活动区。
- **切分语义不可混淆**：`seed 3970` 8:1:1 检验的是**跨活动区泛化**，不是跨太阳活动周（SC24→SC25）或时间向前（year-forward）外推；若改为按年份切分（如训练 $\le$2022、测试 2024–2025），须在同一切分上重训强基线（至少含端到端 Swin-B/ViT-B/16/ResNet-152 与强表格模型），禁止仅以冻结轻量视觉特征+逻辑回归（如 DeiT-Tiny+logreg）作为“最强可比基线”宣称突破学界前沿。
- **输入保真度**：从 MP4 解码低分辨率 JPEG 替代 600×600 PNG/FITS 会引入压缩与分辨率损失，比较结果时须显式声明。
