---
id: kb_concept_flare_cme_association_and_limb_001
type: concept
title: 耀斑-CME关联预测与4π全日球层临边耀斑前沿
source_type: literature
source_ref: "Li, Yurchyshyn & Wang 2026 (arXiv:2604.10016); 4pi Full-Heliosphere Limb-Flare Framework 2026 (Space Weather, doi:10.1029/2025sw004582)"
confidence: high
status: canonical
valid_range: 耀斑是否伴随日冕物质抛射（爆发性vs约束性耀斑）识别，以及临边/东临边刚转入活动区（|lon|>60°）的耀斑预警
related_ids: [kb_concept_flare_cme_boundary_001, kb_data_source_jw_fd_v2_001, kb_concept_flare_forecasting_sota_landscape_001]
---

在业务空间天气预警中，单纯预测日面中心区域（$|\mathrm{lon}| \le 60^\circ$）的软 X 射线耀斑等级仍存在两大高风险盲区：**耀斑是否伴随 CME（爆发性 vs 约束性耀斑）**，以及**临边及刚越过东临边的活动区爆发**。

## 2026 前沿进展

1. **耀斑—CME 关联预测**（Li, Yurchyshyn & Wang 2026, `arXiv:2604.10016`）：
   - 并非所有大耀斑都伴随 CME（如约束性 X 级耀斑）；结合 SDO/HMI 磁图与混合神经网络预测耀斑是否伴随 CME，是区分纯无线电中断风险与地磁暴/SEP 风险的关键下一步。
   - 实验设计中必须把“预测耀斑发生（Flare）”与“给定耀斑预测伴随 CME（Flare-CME Association）”设为两个独立目标，不能混用标签。
2. **4π 全日球层临边耀斑预测框架**（Space Weather 2026, `doi:10.1029/2025sw004582`）：
   - 传统基于 HMI LoS/SHARP 的模型普遍施加 $|\mathrm{lon}| \le 60^\circ$ 过滤（包括 JW-FD_V2），导致东临边新转入活动区成为天然漏报区；
   - 该框架利用表面磁通输运（SFT）生成全日面径向磁场图、引入相对可见临边的“可见度指数”，并融合**太阳背面日震学（far-side helioseismology）**监测背面涌现活动区，显著降低了东临边及临边外缘耀斑的漏报（False Negatives）。

## 适用边界

在常规 $|\mathrm{lon}| \le 60^\circ$ 活动区基准（如 JW-FD_V2）上评测的模型，报告中必须显式声明对临边活动区无覆盖能力，不得将日面中心区成绩外推至全日面/临边业务覆盖率。
