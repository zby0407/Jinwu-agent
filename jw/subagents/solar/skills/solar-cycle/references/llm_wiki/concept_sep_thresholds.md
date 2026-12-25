---
id: kb_concept_sep_thresholds_001
type: concept
title: 太阳高能粒子、质子事件和辐射风暴阈值
source_type: literature
source_ref: "S33 https://www.swpc.noaa.gov/products/goes-proton-flux; S34 https://www.swpc.noaa.gov/noaa-scales-explanation; S35 https://ccmc.gsfc.nasa.gov/challenges/sep/validation/; P59 doi:10.1029/2018sw001915"
confidence: medium
status: canonical
valid_range: GOES 积分质子通量；区分能道、监测时刻与业务产品
related_ids: [kb_mechanism_sep_transport_001, kb_data_source_goes_protons_001, kb_experiment_paradigm_sep_warning_001, kb_concept_sun_earth_events_001, kb_concept_flare_cme_boundary_001]
---

太阳高能粒子（SEP）不只有质子。太阳质子事件（solar proton event）要指定观测位置、能量下限、积分通量阈值、平均窗口和持续规则。1 pfu 为每平方厘米、每秒、每球面度一个质子。通量峰值、时间积分得到的注量、首次达标时刻是三种目标。

SWPC 的 5 分钟积分通量中，≥10 MeV 达 10 pfu 对应 S1，之后 100、1000、10000、100000 pfu 对应 S2–S5。≥100 MeV 达 1 pfu 是另一初始警报条件，不是 S1。太阳辐射风暴 S、无线电中断 R 与地磁风暴 G 不可互推。

把连续确认与首次越阈分开。以 Zhong 等用的 >10 MeV、连续三点 ≥10 pfu 为例，若三个合格五分钟点标作 12:00、12:05、12:10，事件首点是 12:00，到 12:10 才具备三点确认条件，另有传输延迟。12:05 发布的消息即使早于确认，也不是首次达标前的预警。示例不是对所有 SWPC 产品的确认规则。
