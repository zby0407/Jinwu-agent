import { chartSvg } from "./chart";

const wide = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(chartSvg());
const compact = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(chartSvg(true));

export function Comparison() {
  return (
    <picture className="art-chart">
      <source media="(max-width: 530px)" srcSet={compact} />
      <img src={wide} alt="末项从 10 换为 100，排序后的第三个数仍是 6。两组中位数相同。" />
    </picture>
  );
}
