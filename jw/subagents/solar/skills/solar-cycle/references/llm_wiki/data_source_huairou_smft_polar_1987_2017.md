---
id: kb_data_source_huairou_smft_polar_1987_2017
type: data_source
title: 怀柔太阳观测站 SMFT 极区纵向磁场（1987–2017）
source_type: dataset_doc
source_ref: "项目分期工程记录与 load_polar_huairou.py；NADC https://nadc.china-vo.org/res/r100776/ 报告 pp.1–5；IAU FITS 4.0 https://fits.gsfc.nasa.gov/fits_standard.html §§4.4,5.3,8,9；Su et al. 2024 10.3390/universe10080314 §2.1"
confidence: medium
status: candidate
valid_range: 1987–2017 特定历史归档的格式与诊断，不是新用户本机库存，不保证完整覆盖或通过标定
related_ids: [kb_data_source_huairou_smft_polar_1987_2001]
---

## 从怀柔 FITS 头到可比较的磁场数据

先按观测模式、相机、分量、单位和标定状态分期，不能仅按年份把 .dat、单层和双层 FITS 连成太阳活动周序列。下文工程统计来自既有归档记录，不代表当前用户有同一批文件或台站在缺口期没有观测。

- NADC《太阳物理数据标准化规范化报告》pp.1–5 描述 UT 文件名。示例 ar88065 为 1988 年第 065 个活动区，不是 NOAA 区号。核 WAVELNTH、DATE_OBS/TIME_OBS 或 DATE-OBS；DATE 可为头创建时刻。报告是规范建议，不保证旧帧已实施。
- FITS 4.0 §§4.4、5.3：查 HDU、BITPIX、NAXISn、字节序。整型先判 BLANK，浮点排 NaN，再按 BZERO + BSCALE × 存储值取物理量、核 BUNIT；若库已缩放勿重复。§§8–9：核 CTYPE、CRPIX、CRVAL、CDELT、旋转与投影、TIMESYS；未知指向或时标不能靠文件名补全。
- 双层图先查配准、偏振顺序和线位；在已确认互补圆偏振且校正串扰的条件下，才把归一化差分解释为 V/I。按同日同视场 HMI 检查符号、截距和斜率，按季节、半球、场强分层留出，不能用同一批匹配像素自证。无可靠 WCS 时先恢复盘心、尺度、B₀、P 角和相机滚转，固定纬带前不做跨期定量预测。

## 历史工程记录（非生产结论）

1987–2001 年 `.dat` 数据已经形成日表和月表。2002–2017 本地 FITS 工程产品已于 2026-08-03 生成：

- `data/huairou_polar_precursor_2002_2017_daily.csv`：287 行、2811 个文件观测
- `data/huairou_polar_precursor_2002_2017_monthly.csv`：108 行
- 实际覆盖 2002–2009、2015–2017；2010–2014 无有效本地极区记录

与 1987–2001 产品合并后的档案和特征表为：

- `data/huairou_polar_precursor_1987_2017_daily.csv`：1483 行
- `data/huairou_polar_precursor_1987_2017_monthly.csv`：342 行
- `features/cycle_features_1987_2017.csv`：24 个太阳活动周、29 列
- `features/cycle_features.csv`：同步更新的规范特征表

特征窗口若跨越仪器或单位转换，不直接平均。构建器选择有效月份覆盖最多的单一 `instrument_epoch + signal_unit + signal_definition`，并记录选择策略、窗口年代数和被排除行数。周期 24 因此使用 2002–2008 PULNIX-16 的 5 个有效月份，排除 3 行 2009 标定 V/I。所有极区代理仍标记为 `within_epoch_only`，不同活动周采用不同仪器年代时不得直接解释绝对幅值差异。

运行参数为：2002–2008 使用南北条带 100 行和中心 320×240 参考区；2009、2015–2017 使用 `calibrated_vi` 和中心圆半径 150。2010 的 15 个文件均为 `wpl`，未进入产品。

不同年代没有同期交叉标定，合并表必须保留 `instrument_epoch`、`camera`、`source_format`、`signal_definition`、`signal_unit` 和 `calibration_status`。跨年代下游实验只能作为探索性结果，不能把原始幅度解释为连续、同单位的物理磁场。

## 已验证的文件格式

| 年代 | 图像布局 | BITPIX | 相机 | 字节序处理 |
|---|---:|---:|---|---|
| 2002–2008 | 640×480，单层 | 16 | PULNIX 6701AN | 文件载荷为非标准小端；读取后必须按确定规则交换字节 |
| 2009–2010 | 2×1000×992 | 32 | PULNIX 6701AN | 文件载荷为非标准小端；读取后必须按确定规则交换字节 |
| 2015–2017 | 2×992×992 | 32 | IMPERX 1M48 | 标准 FITS 字节序，不交换 |

解码只能依据 `shape + BITPIX + CAMERA` 的已知组合，禁止依据像素数值范围自动猜测。所有数据转为浮点后再做差分、除法和统计；非有限值、零填充、整型端点饱和值以及 V/I 零分母均作为无效像素。

## 双层信号诊断

诊断阶段同时比较以下候选信号：

- `plane0`
- `plane1`
- `difference = plane0 - plane1`
- `vi = (plane0 - plane1) / (plane0 + plane1)`
- `calibrated_vi = CALIBRAT × vi`

真实样本显示两个原始 plane 高度相关，派生的差分和 V/I 才呈现明显磁结构。正式本地运行显式采用 `--fit-signal calibrated_vi`；加载器仍不设置隐式双层默认值，以防服务器批处理时误用其他信号。

## 孔径候选

- 640×480：南北极分别取顶部/底部条带，诊断高度为 80、100、120 行；中心 320×240 区域作为零偏参考。
- 992×1000 和 992×992：比较中心圆半径 100、150、200，中心方 200×200、300×300，以及顶部/底部 100 行条带。
- 诊断输出位于 `artifacts/aperture_test/`，包括逐文件 CSV、日汇总、稳定性摘要、信号切片、孔径曲线和有效像素率分布。

## 过滤与覆盖

- 默认跳过文件名或 `HSOS_NO` 含 `wpl` 的全日面文件。
- 默认跳过 `S*` 小视场或 `CONTENT='S'` 文件。
- 仅接受 `npl`/`spl` 极区标识以及已知的 NAXIS、BITPIX、shape、camera 组合。
- 本地 2010 年共 15 个 FITS，全部为 `wpl`，因此正式极区序列保留 2010 缺口。
- 本地处理范围为 2002–2010、2015–2017；本记录不覆盖其余年代，2020–2023 另有诊断。
- 2002–2008 有 4 个 `CONTENT=Q/R/T/U` 非纵场文件被排除。
- 2015-08-15 有 19 个文件的 FITS 头为全零、缺少 `SIMPLE` 卡，作为损坏文件排除。
- 2002–2008 的 `detector_count_proxy` 与后期 `header_calibrated_proxy` 不是同一单位；合并产品只用于带分代元数据的档案和探索，禁止直接拟合跨年代绝对幅度。

## 诊断与服务器命令

```powershell
python jw\subagents\solar\skills\solar-cycle\scripts\diagnose_polar_huairou.py `
  --polar-dir "D:\极区前兆" `
  --output-dir artifacts\aperture_test
```

参数确认后，服务器按年运行同一加载器，并为每年提供独立日表、月表和错误日志。模板中的 `<SIGNAL>`、`<APERTURE_MODE>` 和相应尺寸必须替换为诊断后确认的值：

```powershell
python jw\subagents\solar\skills\solar-cycle\scripts\load_polar_huairou.py `
  --polar-dir "<SERVER_ARCHIVE>" `
  --start-year <YEAR> --end-year <YEAR> `
  --fit-signal <SIGNAL> --fit-aperture-mode <APERTURE_MODE> `
  --output "data/huairou_<YEAR>_daily.csv" `
  --monthly-output "data/huairou_<YEAR>_monthly.csv" `
  --errors-output "artifacts/huairou_<YEAR>_errors.jsonl"
```

参数确认前不得批量执行该模板。
