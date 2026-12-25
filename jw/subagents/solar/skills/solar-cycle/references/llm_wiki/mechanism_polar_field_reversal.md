---
id: kb_mechanism_polar_field_reversal_001
type: mechanism
title: 极区磁场反转与重建
source_type: literature
source_ref: "Sun et al. 2015 10.1088/0004-637X/798/2/114 摘要与 arXiv:1410.8867 §2；Wang 等 2026 10.3847/2041-8213/ae8765 摘要；Sun 2018 arXiv:1801.04265 §1.2"
confidence: high
status: canonical
valid_range: 有可靠极性、覆盖与几何标定的极场序列；无符号代理或补极图不能独立确定换号
related_ids: [kb_mechanism_surface_flux_transport_001, kb_mechanism_polar_precursor_001, kb_concept_polar_field_observable_001, kb_concept_hale_cycle_001]
---

活动区衰变后的向极磁通带既可抵消旧极场，也可能加强或暂时削弱新极场。反转不是一个全球同时发生的瞬间。Sun 等用第 24 周 HMI 观测发现北部多次反转，南北高纬平均场和全球轴向偶极的换号日期不同。Wang 等的第 25 周未来涌现模拟说明，暂弱不等于极小期必弱；这不是对未来磁场的观测。

## 反转日期如何进入预报

1. 分南北固定仪器、纬带、磁场正方向、最低可见面积、噪声带和连续确认要求。先用有符号日值按月汇总。初次跨零、持久换号和可宣布确认的日期分列；中间缺测按区间删失，不把插值穿零算一次观测。
2. 逐期重放，在签发日仅使用已确认记录。用事后最后一次过零倒推“反转后几年”会泄漏；不足时保留未决，勿把不同半球相互补齐。怀柔的 field_mean_abs 不携带符号。
3. 检查过零是否跟 B₀、孔径漂移或仪器切换同步。HMI 整周补极图与日更补极图分开，查 N_EXTRAP/S_EXTRAP 及填补区；有外推或前后年度内插时，另用实测像素和同期独立观测核对。若仅补极层换号或换纬带后时序颠倒，先查几何与缺测。
