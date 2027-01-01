import { comparisonPairs } from "@/lib/artifactComparison";
import type { Revision } from "@/lib/chatArtifacts";

export function MetricPreview({ revision }: { revision: Revision }) {
  const pairs = comparisonPairs(revision.body);
  if (!pairs.length) {
    const rows = revision.rows?.filter(row => row.metrics).slice(0, 3);
    return rows?.length ? <span className="art-comparison">
      {rows.map((row, index) => <span key={index}>
        <span>{row.name}</span><strong>{row.metrics}</strong>
      </span>)}
    </span> : null;
  }
  const max = Math.max(...pairs.flatMap(pair => [Number(pair.before), Number(pair.after)])) || 1;
  return (
    <span className="art-metrics">
      <span className="art-legend"><span>变化前</span><span>变化后</span></span>
      {pairs.map(({ label, before, after }, index) => (
        <span key={index} className="art-metric">
          <span title={label}>{label}</span>
          <span className="art-bars" aria-hidden>
            <span style={{ width: Number(before) / max * 100 + "%" }} />
            <span style={{ width: Number(after) / max * 100 + "%" }} />
          </span>
          <span>{before} <span>→</span> <strong>{after}</strong></span>
        </span>
      ))}
    </span>
  );
}
