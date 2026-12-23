---
id: kb_concept_flare_forecasting_sota_landscape_001
type: concept
title: 太阳耀斑预测前沿进展谱系（2023–2026）
source_type: literature
source_ref: "Shao et al. 2025 Review (arXiv:2511.20465); Shao et al. 2026 JW-FD_V2 (arXiv:2608.19195v3); Roy et al. 2025 Surya (arXiv:2508.14112); Riggi et al. 2025 (arXiv:2510.23400); Zhao et al. 2026 (arXiv:2605.17369); Space Weather 2026 (doi:10.1029/2026sw005010)"
confidence: high
status: canonical
valid_range: 2023–2026年数据驱动与物理引导太阳耀斑预测方法谱系；引用具体指标时必须同时保留其数据集、模态、切分与目标定义
related_ids: [kb_data_source_jw_fd_v2_001, kb_data_source_flare_benchmark_datasets_001, kb_experiment_paradigm_flare_baselines_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

2023–2026 年太阳耀斑预测已从早期单帧物理特征分类器全面演进至**多模态视觉-物理融合、时空 Transformer / 状态空间模型、太阳物理原生分辨率基础模型与领域多模态大模型（MLLM）**，同时学界对防泄漏审计、跨太阳活动周（SC24→SC25）泛化、临边耀斑与“静默后首发”失效模式建立了严格共识。

## 五代方法演进与代表性前沿（已核验文献）

1. **物理参数与强表格/时序模型（SHARP / LoS 特征）**：
   - 在严格防泄漏的 SC24→SC25 基准（17 个 SHARP 参数，12 h 窗，24 h $\ge$M1.0 真实通量标签，`doi:10.22541/essoar.15010619/v2` 与 `doi:10.22541/essoar.15013060/v1`）上，调优后的逻辑回归与梯度提升树（HGB）展现出稳健的跨周期迁移能力；预注册检验显示：**近期耀斑历史带来 +0.03 至 +0.08 TSS 增益，当前磁场状态带来 +0.02 至 +0.09 TSS 增益，而单纯增加 11–24 h 磁参数时间演化项仅带来 -0.009 至 +0.018 的微小且不稳定变化**。
   - 结合领域知识特征与类别相关奖励框架（**CDR-Transformer**，Wu et al. 2026，`arXiv:2602.16264`）及多变量时序全局跨时间注意力融合（**GCTAF**，Vural et al. 2025，`arXiv:2511.12955`）进一步提升了强不平衡场景下的高能耀斑检测；融合 LoS 与矢量磁参数稳定优于单一磁场模态，且 SHAP 归因一致指向 `R_VALUE` 与 `TOTUSJH`。

2. **端到端视觉骨干（CNN / ViT / Swin）**：
   - 在 **JW-FD_V2** 预印本表 9 的 15 年 AR 隔离 8:1:1 基准（$B_{\mathrm{th}}=800\text{ G}$，24 h）上，所列视觉模型的 TSS 高于 29 维磁特征 SVM：$\ge$M1.0 任务中 **Swin-B 达 TSS 0.6960 / ROC-AUC 0.9178**（ViT-B/16 0.6801、ResNet-152 0.6611、SVM 0.6125）；$\ge$M5.0 Swin-B 达 **TSS 0.7690 / ROC-AUC 0.9501**；$\ge$X1.0 Swin-B 达 **TSS 0.8426 / ROC-AUC 0.9575**（`arXiv:2608.19195v3`）。
   - 这意味着**冻结小型视觉主干（如 DeiT-Tiny）接线性/浅层融合绝不代表视觉 SOTA**；任何声称改进磁图预测的新架构，必须与端到端现代视觉骨干（Swin/ViT/ResNet）在同协议下正面比较。

3. **多模态与多波段时空融合（HMI + AIA + 物理参数 / XRS）**：
   - **双分支交叉注意力多模态融合**（Zhao et al. 2026，ApJS，`arXiv:2605.17369`）：以交叉注意力融合磁图与磁参数并在活动区隔离五折 CV 下评测，$\ge$C 级达 TSS 0.661 / HSS 0.658，多分类 X 级达 TSS 0.780 / HSS 0.775。
   - **多波段活动区 Transformer**（Space Weather 2026，`doi:10.1029/2026sw005010`）：在 SDOBenchmark 上结合预训练 ViT、轻量卷积、显式时间差分与注意力时序汇聚，24 h M 级预报跨多随机种子均值达 **TSS 0.81 ± 0.04、HSS 0.73 ± 0.05**。
   - **多波段+SHARP 短临融合**（ApJ 2026，`doi:10.3847/1538-4357/ae3827`）：联合 HMI 磁图/连续谱、AIA 193/304 Å 与总无符号磁通/电流螺度（36 min 序列），2 h $\ge$C5.0 预报达 TSS 0.86。
   - **长程状态空间模型（Deep SWM）**（Nagashima & Sugiura 2025，`arXiv:2508.07847`）：结合稀疏掩码自编码器预训练与多层状态空间模型处理 10 通道 SDO 图像长程演化，在 FlareBench 上超过既有基线与人类预报员。
   - **跨模态基础 Transformer 对比**（Riggi et al. 2025，A&C，`arXiv:2510.23400`）：同一框架对比图像（SigLIP2，TSS ~0.60–0.65）、视频（VideoMAE，TSS ~0.60–0.65）与时间序列基础模型（Moirai2 仅用辐射通量时序即达 **TSS ~0.74**），表明辐射/XRS 时序动态与磁图空间结构具有高度互补性。

4. **太阳物理基础模型与领域多模态大语言模型（Foundation Models & MLLMs）**：
   - **Surya 1.0**（NASA/IBM，Roy et al. 2025，`arXiv:2508.14112`）：366M 参数原生 $4096\times 4096$ 全日面 13 通道（8 AIA + 5 HMI）时空 Transformer，采用频谱门控（spectral gating）与长短程注意力，以时间推进自回归预训练，LoRA 微调在 SuryaBench 全日面 M/X 耀斑预测上达 TSS ~0.436（较 AlexNet ~0.358 提升显著，且支持零样本爆发演化外推）。
   - **JW-Flare**（Shao et al. 2025，`arXiv:2511.08970`）：首个面向太阳耀斑预测的多模态大语言模型（MLLM），联合微调活动区物理参数文本与磁场图像，在其测试集 18,949 样本中检出全部 79 个 X 级耀斑（TSS 0.95、TPR 1.00），并验证了太阳物理领域的参数缩放规律。
   - **LLMFlareNet**（Li et al. 2026，`arXiv:2601.22811`）：基于可解释 LLM + SHAP 的业务化日级 $\ge$M 耀斑预测系统，十折 CV 混合 AR 达 TSS 0.720 ± 0.040，日级业务对比优于 NASA/CCMC（0.680 vs 0.571）与 SolarFlareNet（0.689 vs 0.661）。

5. **关键业务失效模式与前沿攻关方向**：
   - **静默后首发（Storm After the Calm）**：Camporeale & Berger (2025, `arXiv:2508.01114`) 对 NOAA SWPC 26 年（1998–2024）官方预报验证表明，SWPC 预报未稳定优于气候率/持续性/简单逻辑回归，且在超过 30 个静默日后的首个 X 级事件上存在严重漏报与高虚警（66 正例中漏 10、虚警 1,257）。
   - **临边与背面耀斑**：传统 $|\mathrm{lon}|\le 60^\circ$ 模型天然盲区；2026 年 4π 全日球层框架（`doi:10.1029/2025sw004582`）引入表面磁通输运与背面日震学，显著减少东临边漏报。

## 核心警示

上述不同论文的绝对 TSS/HSS **绝不可脱离协议直接对比**；规划实验时必须依据目标数据集（如 JW-FD_V2、SWAN-SF、SuryaBench）、输入模态与切分口径，从中选取**同口径强基线**作为真正的 SOTA 参照。
