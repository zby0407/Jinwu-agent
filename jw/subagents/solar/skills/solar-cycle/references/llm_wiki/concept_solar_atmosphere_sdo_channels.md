---
id: kb_concept_solar_atmosphere_sdo_channels_001
type: concept
title: 太阳大气分层与SDO/AIA-HMI多波段物理对应
source_type: literature
source_ref: "Lemen et al. 2012, Solar Physics 275, 17; Scherrer et al. 2012, Solar Physics 275, 207; Roy et al. 2025 Surya (arXiv:2508.14112)"
confidence: high
status: canonical
valid_range: 2010年5月起SDO卫星AIA与HMI观测数据；多模态耀斑预测与太阳物理基础模型（如Surya 13通道）输入通道选择
related_ids: [kb_data_source_hmi_sharp_001, kb_data_source_flare_benchmark_datasets_001, kb_concept_flare_forecasting_sota_landscape_001, kb_concept_solar_flare_001]
---

现代多模态耀斑预测模型与太阳物理基础模型（如 **Surya** 13 通道、**SDOBenchmark**、**Deep SWM**）之所以显著超越单一光球磁图，根本原因在于不同波段同步探测了从光球磁储能到色球/日冕前兆增亮的不同大气高度与温度层：

| 仪器与通道 | 主导离子 / 物理量 | 特征温度 $\log T\ (\mathrm{K})$ | 对应太阳大气层与耀斑前兆角色 |
|---|---|---|---|
| **HMI $B_{\mathrm{LoS}}$ / Vector $\mathbf{B}$** | Fe I 6173 Å 塞曼分裂 | $\sim 3.7$（~5800 K） | 光球磁场、PIL、剪切与磁通涌现（磁储能底边界） |
| **HMI Continuum** | 6173 Å 连续谱 | $\sim 3.7$ | 黑子本影/半影与 $\delta$ 型结构形态 |
| **AIA 1700 / 1600 Å** | 紫外连续谱 / C IV | $3.7\text{ / }5.0$ | 温度极小区 / 过渡区；耀斑带与前兆紫外增亮 |
| **AIA 304 Å** | He II | $4.7$（~50,000 K） | 色球与过渡区；暗条（filament）抬升与爆发监测 |
| **AIA 171 Å** | Fe IX | $5.8$（~0.6 MK） | 上过渡区与宁静日冕环几何结构 |
| **AIA 193 / 211 Å** | Fe XII, XXIV / Fe XIV | $6.2\text{ / }6.3$（1.5–2 MK） | 活动区热冕环、冕洞与耀斑高温热等离子体（193 Å 含 20 MK 成分） |
| **AIA 335 Å** | Fe XVI | $6.4$（~2.5 MK） | 活动区热核心辐射 |
| **AIA 94 / 131 Å** | Fe XVIII / Fe XXI | $6.8\text{ / }7.0$（6–10+ MK） | **高温耀斑等离子体与日冕电流片**（爆发前预热与脉冲期最敏感通道） |

## 多模态建模注意

- AIA 仪器灵敏度随在轨年限存在显著退化，跨周期（2010–2025）使用必须做曝光归一化与退化校正（如 SuryaBench 管线）；
- 仅用 HMI LoS 磁图（如 JW-FD_V2）缺少色球/日冕预热信号，因此在对比纯磁图模型与 HMI+AIA 多波段模型时必须显式声明模态差异。
