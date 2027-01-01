import { BookOpen, ChevronDown, ChevronRight, GitBranch, Lightbulb, Star } from "@/components/kubai-icons";
import { stripSwarmPrefix } from "@/lib/taskLink";
import type { TaskSwarmComparisonRow, TaskSwarmInfo } from "@/lib/tasks";
import { BranchState, CollapsibleTaskMarkdown } from "./TaskElements";

const outcomes: Record<string, string> = {
  positive: "正向", neutral: "中性", negative: "负向",
  failed: "失败", interrupted: "已中断", canceled: "已取消",
};

function progressLabel({ status, progress, branches }: TaskSwarmInfo) {
  const { total, settled, done } = progress;
  if (status === "canceled") return "已取消";
  if (!total) return status === "proposed" ? "待启动" : "暂无分支";
  // Settled includes interrupted, canceled and failed experiments.
  const completed = done ?? branches?.filter(branch => branch.branch_state === "done").length;
  const label = completed === settled ? "已完成" : "已结束";
  return `${settled}/${total} ${label}`;
}

function Comparison({ row, state }: { row: TaskSwarmComparisonRow; state?: string }) {
  // The server defaults an empty comparison to neutral. It isn't a finding.
  const facts = [
    ["核心指标", row.key_metrics],
    ["相对基线", row.vs_baseline],
    ["统计说明", row.statistical_note],
  ].filter(([, value]) => value?.trim());
  const outcome = row.outcome !== state && (row.outcome !== "neutral" || row.verdict || facts.length)
    ? outcomes[row.outcome] : null;
  if (!outcome && !row.verdict && !facts.length) return null;
  return <div className="swarm-branch-comparison">
    {(outcome || row.verdict) && <p>
      {outcome && <span data-outcome={row.outcome}>{outcome}</span>}
      {row.verdict}
    </p>}
    {facts.length > 0 && <dl>{facts.map(([name, value]) =>
      <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
    )}</dl>}
  </div>;
}

export function TaskSwarmOverview({ swarm, onSelectTask }: {
  swarm: TaskSwarmInfo; onSelectTask?: (id: string) => void;
}) {
  const { code, synthesis, branches = [], papers = [], deferred_ideas: deferred = [] } = swarm;
  const comparisons = synthesis?.comparison_table ?? [];
  const recommended = synthesis?.recommended_branch ?? swarm.recommended_branch;
  // Match by key, keeping even partial reports and rows from older snapshots.
  const rows = [
    ...comparisons.map(result => ({ result, branch: branches.find(b => b.branch_key === result.branch_key) })),
    ...branches.filter(b => !comparisons.some(row => row.branch_key === b.branch_key)).map(branch => ({ branch, result: null })),
  ];

  return <section className="task-swarm-overview" aria-label="并行研究集群">
    <header>
      <div className="swarm-overview-heading">
        <h3><GitBranch size={17} aria-hidden="true" />并行研究</h3>
        <span className="swarm-overview-code">{code}</span>
        <span className="swarm-overview-count">{progressLabel(swarm)}</span>
      </div>
      {synthesis?.summary?.trim() && <CollapsibleTaskMarkdown content={synthesis.summary} maxHeight={108} />}
    </header>
    {rows.length > 0 && <ul className="swarm-overview-list" aria-label="验证分支">
      {rows.map(({ branch, result }, index) => {
        const key = branch?.branch_key ?? result?.branch_key;
        const id = branch?.task_id;
        const title = stripSwarmPrefix(branch?.title || "").trim();
        const name = title || swarm.proposals?.find(p => p.branch_key === key)?.title || `研究分支 ${index + 1}`;
        return <li key={`${key}-${index}`} data-branch-key={key}>
          <button type="button" className="swarm-branch-link" title={title ? undefined : key}
            disabled={!id || !onSelectTask} onClick={() => id && onSelectTask?.(id)}>
            <span className="swarm-branch-meta">
              {branch && <BranchState state={branch.branch_state} />}
              {branch?.task_code}
              {recommended && recommended !== "none" && recommended === key &&
                <span className="swarm-branch-pick"><Star size={12} aria-hidden="true" />推荐</span>}
            </span>
            <span className="swarm-branch-title">{name}</span>
            {id && onSelectTask && <ChevronRight size={15} aria-hidden="true" />}
          </button>
          {result && <Comparison row={result} state={branch?.branch_state} />}
        </li>;
      })}
    </ul>}
    {papers.length > 0 && <details>
      <summary><BookOpen size={16} aria-hidden="true" />参考文献<span>{papers.length}</span><ChevronDown size={15} aria-hidden="true" /></summary>
      <ul>{papers.map(paper => <li key={paper.id}>
        [{paper.id}] {paper.url ? <a href={paper.url} target="_blank" rel="noreferrer">{paper.title}</a> : paper.title}
        {paper.year ? ` (${paper.year})` : ""}
      </li>)}</ul>
    </details>}
    {deferred.length > 0 && <details>
      <summary><Lightbulb size={16} aria-hidden="true" />暂缓方向<span>{deferred.length}</span><ChevronDown size={15} aria-hidden="true" /></summary>
      <ul>{deferred.map((idea, index) => <li key={index}>
        <strong>{idea.title}</strong>
        {idea.reason && <p>{idea.reason}</p>}
        {idea.future_requirement && <p>{idea.future_requirement}</p>}
      </li>)}</ul>
    </details>}
  </section>;
}
