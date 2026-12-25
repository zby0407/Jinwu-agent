# 从日冕到近地：先选要验证的事件

若问题是“耀斑是否伴发抛射”，沿用[耀斑关联](../concept_flare_cme_association_and_limb.md)。给定已经观测到的抛射，能否抵达地球是另一组样本。多段问题从[分支与反例](../concept_sun_earth_events.md)开始，按目标分别保留未发生、未知与没有预报的情况。

| 任务入口 | 物理解释与反例 | 数据和时钟 | 实验设计 |
|---|---|---|---|
| `cme_arrival` · [激波还是主体](../concept_cme_impact.md) | [约束与失稳](../mechanism_cme_eruption.md)、[三维与侧翼](../mechanism_cme_propagation.md) | [遥感、预报、原位三表](../data_source_cme_catalogs.md) | [先判命中，再比到时](../experiment_paradigm_cme_arrival.md) |
| `solar_wind` · [速度、相位还是磁场](../concept_solar_wind_targets.md) | [开放场与复现失效](../mechanism_coronal_hole_wind.md) | [上游实测与 OMNI](../data_source_solar_wind_omni.md) | [前一转基线](../experiment_paradigm_solar_wind_recurrence.md) |
| `sep_warning` · [能道和事件定义](../concept_sep_thresholds.md) | [种子粒子与连接](../mechanism_sep_transport.md) | [积分通量与预警消息](../data_source_goes_protons.md) | [越阈前的有效签发](../experiment_paradigm_sep_warning.md) |
| `geomagnetic_response` · [Kp 与 Dst](../concept_geomagnetic_indices.md) | [耦合和衰减](../mechanism_magnetosphere_coupling.md) | [窗起点、中心和版本](../data_source_kp_dst.md) | [净提前量与分目标计分](../experiment_paradigm_geomagnetic_response.md) |

例：研究“高速流是否影响 CME 到时”时，先用签发前资料重构背景风。保持相同源、几何、传播算法与截止时间，只替换风场；比较每组的可用率、空报、漏报和共同命中误差。若改用事后 OMNI 才有效，证据止于误差来源，不是可交付的增益。

交接时给出观测窗、首次可见、签发、有效窗、确认与版本，均用 UTC。把原始表和关联判断分开存。窗口、容差和算法示例是建议的预注册方案；产品定义和文献适用范围见[证据表](../_meta/sources/sun_earth_evidence.md)。资料不足时保留缺口，不能把本文当成数据已经就绪、已有实验结果或业务发报授权。
