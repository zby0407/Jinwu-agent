// Self-contained demonstration. Nothing here dispatches work to a research session.
export type Plan = { id: string; versions: PlanVersion[] };
export type PlanVersion = { title: string; body: string; author: string };
export type Reference = { id: Plan["id"] | "A3"; version: number };
export type Attachment = { name: string; type: string; content: string };

export const initialPlans: Plan[] = [
  {
    id: "A1",
    versions: [{
      title: "单点替换对照实验",
      author: "规划专家",
      body: `### 研究问题

将序列 **2、4、6、8、10** 的最后一项改成 **100**，中位数是否变化？平均数对同一次替换有多敏感？

### 实验步骤

1. 保持前四个数及样本量不变，仅替换第五个数。
2. 将两组样本分别从小到大排列，取第 3 个数作为中位数。
3. 分别计算两组的算术平均数，记录两个统计量的变化。

### 判断标准

若两组的第 3 个数相等，则中位数在**这次替换**下保持不变。将平均数的变化作为对照。

### 交付要求

提供排序对照图、两组指标的 CSV 数据，以及可独立运行的复算脚本。`,
    }],
  },
  {
    id: "A2",
    versions: [{
      title: "临界值扫描实验",
      author: "规划专家",
      body: `### 研究问题

从多大的替换值开始，中位数会一直保持为 6？如果改成更小的数，结论还成立吗？

### 实验步骤

1. 固定 **2、4、6、8**，将末项记为 x。
2. 分别取 x = 0、4、5、6、7、10、100，对每组样本重新排序。
3. 记录每组的第 3 个值，再按 x 与 4、6 的大小关系分段推导。

### 判断标准

逐点核对实测中位数与分段公式，单独检查 x = 4 和 x = 6 两个边界。若有偏差，列出反例。

### 交付要求

输出替换值与中位数的关系图，给出中位数保持不变的区间和边界样本。`,
    }],
  },
];

export const sourcePlan: Reference = { id: "A1", version: 1 };
export const resultVersions = [
  {
    title: "末项替换后的中位数检验",
    author: "统计专家",
    summary: "末项从 10 改为 100 后，两组数据的中位数均为 6。",
    body: `### 计算过程

原始序列为 2、4、6、8、10，替换后为 2、4、6、8、100。两组都已按升序排列，样本量为 5，居中位置为第 3 位。

| 指标 | 替换前 | 替换后 | 变化量 |
| --- | ---: | ---: | ---: |
| 中位数 | 6 | 6 | 0 |

本版仅核对中位数。`,
  },
  {
    title: "中位数稳健性检验报告",
    author: "统计专家",
    summary: "中位数保持为 6，平均数从 6 升至 24。",
    body: `### 指标对照

| 指标 | 替换前 | 替换后 | 变化量 |
| --- | ---: | ---: | ---: |
| 中位数 | 6 | 6 | 0 |
| 平均数 | 6 | 24 | +18 |

### 为什么中位数没变？

两组数据从小到大排列后，第 3 位都是 **6**。末项虽然增加了 90，但它仍是最大值，居中的数没有移位。平均数会计入全部数值，因此增加了 90 ÷ 5 = **18**。

### 适用范围

固定前四个数时，替换值只要不小于 6，中位数就保持为 6。若把末项换成 0，排序后为 0、2、4、6、8，中位数会降到 4。`,
  },
];

export const latestResult: Reference = { id: "A3", version: resultVersions.length };
export const sameRef = (a: Reference, b: Reference) => a.id === b.id && a.version === b.version;
export const refLabel = (ref: Reference) => `${ref.id} · v${ref.version}`;

export function trial(x: number) {
  const values = [2, 4, 6, 8, x].sort((a, b) => a - b);
  return { values, median: values[2], mean: (20 + x) / 5 };
}
export const original = trial(10);
export const changed = trial(100);

export function formatNumber(value: number) {
  return Number(value.toFixed(4)).toString();
}

export function followUp(input: string, ref: Reference) {
  const question = input.trim();
  const value = question.match(/(?:改成|改为|换成|换为|替换成|替换为|(?:末项|最后一项|最后一个数|x)\s*(?:是|为|取|[=＝])|^)\s*(-?\d+(?:\.\d+)?)/i)?.[1];
  if (value && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= 1e6) {
    const sample = trial(Number(value));
    return `末项换成 ${value} 后，按升序排列为 ${sample.values.join("、")}。第 3 个数是 ${sample.median}，所以中位数${sample.median === 6 ? "仍为 6" : "变为 " + sample.median}，平均数为 ${formatNumber(sample.mean)}。`;
  }
  if (/范围|边界|临界|条件|区间|多大|什么情况下|小于|大于/.test(question)) {
    return "末项不小于 6 时，中位数仍为 6。末项介于 4 和 6 之间时，中位数等于这个替换值。末项不大于 4 时，中位数为 4。";
  }
  if (/均值|平均数|平均值|24|18/.test(question)) {
    return "末项增加了 100 − 10 = 90，其余四项不变。样本量是 5，所以平均数增加 90 ÷ 5 = 18，从 6 变成 24。";
  }
  if (/区别|对比|比较|方案|选哪/.test(question)) {
    return "只关心改成 100 的这次变化，可以用单点对照。要判断换成哪些值会改变中位数，则需要扫描临界值。";
  }
  if (/中位数|为什么|复核|排序/.test(question)) {
    return "5 个数的中位数是排序后的第 3 个数。10 和 100 均排在最后，因此替换前后第 3 个数都是 6。";
  }
  return `已在预览中记录对 ${refLabel(ref)} 的追问。这里仅支持本例的本地试算，可以试试“把末项改成 5 呢？”`;
}

export function resultFiles(version: number, chart: string): Attachment[] {
  const mean = version > 1;
  const csv = ["last_value,median" + (mean ? ",mean" : ""),
    ...[original, changed].map(row =>
      [row.values[4], row.median, ...(mean ? [row.mean] : [])].join(",")
    )].join("\n") + "\n";
  const files: Attachment[] = [{ name: "指标对照.csv", type: "text/csv", content: csv }];
  if (mean) {
    files.push(
      { name: "排序对照图.svg", type: "image/svg+xml", content: chart },
      { name: "median_check.py", type: "text/x-python", content:
`from statistics import mean, median

for last in (10, 100):
    values = [2, 4, 6, 8, last]
    print(values, "median =", median(values), "mean =", mean(values))
    assert median(values) == 6
    assert mean(values) == (6 if last == 10 else 24)
` },
    );
  }
  return files;
}
