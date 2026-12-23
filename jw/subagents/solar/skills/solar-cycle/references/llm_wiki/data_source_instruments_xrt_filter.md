---
id: kb_data_source_instruments_xrt_filter_001
type: data_source
title: Hinode/XRT：软 X 射线滤片、污染历史与像元误差
source_type: dataset_doc
source_ref: "instruments126 doi:10.1007/s11207-014-0487-9 作者稿§1 误差与像素图说明、摘要; instruments156（限摘要） doi:10.1007/s11207-010-9685-2 摘要，XRT 在轨污染; instruments125（限摘要） doi:10.1007/s11207-013-0368-7 摘要，四种较厚滤片"
confidence: medium
status: canonical
valid_range: SolarSoft xrt_prep 论文所述处理；需有观测日期、滤片组合、曝光和质量图
related_ids: ["kb_experiment_paradigm_instruments_xrt_ratio_001", "kb_experiment_paradigm_instruments_dem_test_001"]
---

XRT 通过不同分析滤片获得不同温度权重的软 X 射线像，而不是逐像素测光子能谱。保存原始 FITS、两个滤轮位置、曝光、合并方式、处理版本和实际使用的响应曲线。先排除工程帧与非目标滤片；没有滤片状态的图不适合反演。

Kobelski 等区分暗场、渐晕、压缩等系统项及光子统计。该文所述 xrt_prep 提供误差和受污染、尘埃、饱和等像元的位置资料，但不含依赖假设光谱的光子噪声估计。检查处理后单位再换算计数率；掩膜应随同图像变换而非在比值图上事后裁亮点。

污染会改变温度响应；Narukage 等续篇又用在轨活动区数据修订 med-Be、med-Al、thick-Al、thick-Be 的标定。比较跨年弱热成分时分别改响应版本与坏点掩膜，看差异跟随哪个环节。只记录“已跑预处理”不足以约束温度偏差。
