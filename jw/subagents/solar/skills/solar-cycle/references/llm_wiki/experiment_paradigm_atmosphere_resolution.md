---
id: kb_experiment_paradigm_atmosphere_resolution_001
type: experiment_paradigm
title: 针状体分类的盲降质与删失检验
source_type: literature
source_ref: "doi:10.1088/0004-637X/764/1/69 （摘要；arXiv:1212.2969v1 §II Analysis and Results，降质设置）; doi:10.1088/0004-637X/750/1/16 （摘要）; doi:10.1088/0004-637X/759/1/18 （摘要；arXiv:1208.4404v1 §II.1 Data Sets）; doi:10.1088/2041-8205/792/1/L15 （摘要；arXiv:1407.6360v1 §2 Observations and Analysis 观测设置）; https://sdc.uio.no/search/form Archive Search v2.0"
confidence: medium
status: canonical
valid_range: 同一日缘原始序列，可取得帧时和空间响应
related_ids: ["kb_concept_atmosphere_jetclass_001", "kb_data_source_atmosphere_spiculepair_001"]
---

要分清「存在两种动力学」和「两个观测算子产生两类」。先按区域和观测日分组留出，冻结原分辨率上的脊追踪器和人工终点规则。分别只卷积空间响应、只稀疏时间、两者一起改变，并在各组匹配噪声。经典降质研究已证明测得寿命与速度可改变，不能预设改变已解释全部争议。

复查入口是 arXiv:1212.2969v1 §II 的四组 SOT/BFI 日缘静日 Ca II H 观测。其处理含配准和径向增强，联合降质用半高全宽 1″ 的高斯核、38.4 s 时间抽样。该文沿用了早期统计的静日子集，不能把两文算作独立样本复现。

盲标上升、回落、淡出、截尾。基准为原图在共同可见窗口内的轨迹；保存多条合并为一条、一条断裂、整条漏检的对应关系。报速度和持续时间分位数变化、回落识别率及同一轨迹标签转移率，按独立喷流丛重抽；截尾只给寿命下界。

若降质可在留出区域重建文献间的差异，优先解释为选择效应；若多波段和不同节奏下仍保留两组可分的运动与结局，单一分辨率解释受损。原图本身严重叠加时不能把原标签当物理真值。
