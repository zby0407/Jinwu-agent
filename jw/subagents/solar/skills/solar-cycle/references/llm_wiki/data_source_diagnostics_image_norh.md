---
id: kb_data_source_diagnostics_image_norh_001
type: data_source
title: NoRH 历史图像：哪些文件能给出圆偏振
source_type: dataset_doc
source_ref: "diagnostics005 https://soho.nascom.nasa.gov/solarsoft/radio/norh/doc/manuale/node64.html Images，Steady/Event mode 表与 Example; diagnostics006 https://docs.astropy.org/en/stable/api/astropy.units.brightness_temperature.html API 定义、beam_area、Examples — VLA synthetic beam; diagnostics021 doi:10.1007/s11207-017-1152-x 摘要，QT layer 与 beam-like 模型"
confidence: medium
status: canonical
valid_range: SolarSoft 英文手册 Images 所列普通与事件模式 FITS；不适用于另行合成的产品
related_ids: ["kb_concept_diagnostics_image_brightness_001", "kb_mechanism_diagnostics_image_reversal_001"]
---

先解文件码再配对。按 NoRH 旧手册，ifa、ifs、ifz 是全日面，ipa、ips、ipz 为局部。末位 a 是 17 GHz 的 R+L，s 为同频 R−L，z 为 34 GHz 的 R+L。图像单位是 K；普通模式时间串到秒，事件模式另带毫秒位，命名精度不保证积分时长或同时性。手册例 ifa981123_020533 指 1998-11-23 02:05:33 UT 全日面和图。

从头信息核 UTC、合成时段、盘心、符号与增益，17 GHz 和差图统一波束后，在同一天区求差图积分与和图积分之比，并用空区和泄漏估计给分母设门槛。弱信号比值、缺文件、负旁瓣须掩蔽，不能填零；逐像素比值的均值通常不等于积分偏振。

z 没有列出对应差图。不能据它宣布 34 GHz 偏振反转，更不能把别处取得的全日面偏振直接安到一个足点。应另列偏振观测来源、混源程度和可检验范围。
