import { workspaceFileUrl } from "./WorkspaceFileDialog";

import { ResearchReplay, type ResearchFrame } from "./ResearchReplay";

type Attachment = { path: string; sha256: string };
type Case = { id: string; baseline: number; candidate: number };
type Metric = {
  name: string;
  unit?: string;
  direction: "higher" | "lower";
  baseline: number;
  candidate: number;
  delta: number;
  outcome: "improved" | "regressed" | "unchanged";
  improved?: number;
  regressed?: number;
  unchanged?: number;
  improved_cases?: Case[];
  regressed_cases?: Case[];
};

export type ResearchJob = {
  job_id: string;
  status: string;
  name: string;
  progress?: number;
  elapsed_seconds?: number;
  error?: string;
  review?: string;
  kind?: string;
  reason?: string;
  limitation?: string;
  report?: Attachment;
  attachments?: Attachment[];
  journal?: Attachment;
  frames?: ResearchFrame[];
  alerts?: string[];
  attempts?: {
    attempt: number;
    diagnosis: string;
    exit_code: number;
    repair?: string;
  }[];
  score?: {
    n: number;
    missed: number;
    false_alarms: number;
    brier: number;
    calibration_gap: number;
  };
  delivery?: { issues: string[] };
  sampling?: Record<string, { included: number; total: number }>;
  by_metric?: Record<string, string>;
  comparison?: {
    frames?: ResearchFrame[];
    checks?: {
      excluded: Record<string, string>;
      unchecked: string[];
      uncertain_baseline: number;
      uncertain_candidate: number;
    };
    events?: {
      new: string[];
      lost: string[];
      earlier_hours: Record<string, number>;
      extra_windows: number;
    };
    changed: string;
    protocol: string;
    paired_n: number | null;
    metrics: Metric[];
    limitation: string;
    artifacts: { path: string; sha256: string }[];
  };
};

const statusLabel: Record<string, string> = {
  cancelled: "已取消",
  superseded: "已由复验替代",
  indexed: "已纳入回归",
  incomparable: "不可比",
  maintained: "维持",
  weakened: "减弱",
  overturned: "推翻",
  awaiting_truth: "待验真",
  verified: "已验真",
  missing: "缺测 · 等待补录",
  pending: "等待结果",
  running: "运行中",
  completed: "实验已结束",
  compared: "已对照",
  review_returned: "意见已返回",
  failed: "失败",
  outdated: "原件已变更",
  timeout: "等待超时",
  unreviewed: "未复核",
};
const outcome = { improved: "改善", regressed: "退化", unchanged: "持平" };
const fmt = (n: number) => Number(n.toPrecision(6)).toString();

function MetricRow({ metric: m }: { metric: Metric }) {
  return (
    <div className="space-y-1 border-t border-border/70 py-2 tabular-nums">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong>
          {m.name} {m.direction === "higher" ? "↑" : "↓"}
        </strong>
        <span>
          {fmt(m.baseline)} → {fmt(m.candidate)}
        </span>
        <span
          className={
            m.outcome === "regressed"
              ? "text-destructive"
              : "text-muted-foreground"
          }
        >
          {outcome[m.outcome]} · 差值 {m.delta > 0 ? "+" : ""}
          {fmt(m.delta)}
        </span>
      </div>
      {m.improved != null && (
        <div
          className="flex h-1.5 gap-0.5 overflow-hidden rounded-full"
          aria-hidden
        >
          {!!m.improved && (
            <span
              className="bg-emerald-500"
              style={{ flex: m.improved }}
            />
          )}
          {!!m.regressed && (
            <span
              className="bg-rose-500"
              style={{ flex: m.regressed }}
            />
          )}
          {!!m.unchanged && (
            <span
              className="bg-muted-foreground/40"
              style={{ flex: m.unchanged }}
            />
          )}
        </div>
      )}
      {m.improved != null && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            <span className="text-emerald-700 dark:text-emerald-400">
              改善 {m.improved}
            </span>{" "}
            ·{" "}
            <span className="text-rose-700 dark:text-rose-400">
              退化 {m.regressed}
            </span>{" "}
            · 持平 {m.unchanged}
          </summary>
          {(["regressed", "improved"] as const).map((key) =>
            m[`${key}_cases`]?.map((sample) => (
              <p
                key={sample.id}
                className="mt-1"
              >
                {outcome[key]} · {sample.id}{"\u3000"}{fmt(sample.baseline)} →{" "}
                {fmt(sample.candidate)}
              </p>
            ))
          )}
        </details>
      )}
    </div>
  );
}

export function ResearchJobs({
  jobs,
  threadId,
}: {
  jobs: ResearchJob[];
  threadId: string;
}) {
  if (!jobs.length) return null;
  return (
    <section
      aria-label="科研进度与对照"
      className="mx-2 mb-2 max-h-[min(45dvh,22rem)] min-w-0 space-y-2 overflow-auto break-words rounded-xl border border-border bg-background p-3 text-xs"
    >
      {jobs.map((job) => {
        const report = job.comparison;
        return (
          <div key={job.job_id}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong>{job.name}</strong>
              <span
                role="status"
                className="text-muted-foreground"
              >
                {statusLabel[job.status] ?? job.status}
                {job.progress != null ? ` · ${job.progress}%` : ""}
              </span>
              {job.elapsed_seconds != null && (
                <span className="tabular-nums text-muted-foreground">
                  已运行 {job.elapsed_seconds} 秒
                </span>
              )}
              {job.progress != null && (
                <progress
                  className="h-1.5 w-24"
                  aria-label={job.name}
                  value={job.progress}
                  max={100}
                />
              )}
            </div>
            {job.error && <p className="mt-1 text-destructive">{job.error}</p>}
            {job.reason && <p>{job.reason}</p>}
            {job.limitation && <p>{job.limitation}</p>}
            {job.attempts?.map((a, i) => (
              <p key={i}>
                尝试 {a.attempt} · 退出码 {a.exit_code} · {a.diagnosis}{" "}
                {a.repair === "limit_threads"
                  ? "限制并行线程"
                  : a.repair === "backoff"
                  ? "退避重试"
                  : ""}
              </p>
            ))}
            {job.frames && (
              <ResearchReplay frames={job.frames}>
                {job.score && (
                  <p>
                    累计 {job.score.n} 次 · 漏报 {job.score.missed} · 误报{" "}
                    {job.score.false_alarms} · Brier {fmt(job.score.brier)} ·
                    校准差 {fmt(job.score.calibration_gap)}
                  </p>
                )}
                {job.alerts?.map((t) => (
                  <p
                    className="text-amber-700 dark:text-amber-400"
                    key={t}
                  >
                    {t}
                  </p>
                ))}
              </ResearchReplay>
            )}
            {Object.entries(job.by_metric ?? {}).map(([m, s]) => (
              <p key={m}>
                {m} · {statusLabel[s] ?? s}
              </p>
            ))}
            {(job.delivery?.issues ?? []).map((t) => (
              <p
                key={t}
                className="text-amber-700 dark:text-amber-400"
              >
                {t}
              </p>
            ))}
            <div className="flex flex-wrap gap-3">
              {[
                ...(job.attachments ?? []),
                ...(job.report ? [job.report] : []),
                ...(job.journal ? [job.journal] : []),
              ].map((a, i) => (
                <a
                  key={a.path}
                  className="underline underline-offset-2"
                  download
                  href={workspaceFileUrl(a.path, true, threadId)}
                >
                  {a === job.report
                    ? "关联原报告"
                    : a === job.journal
                    ? "变更记录"
                    : job.kind === "package"
                    ? "下载复算包"
                    : job.review
                    ? i === 0
                      ? "复核附页"
                      : "作者更正与回应"
                    : "研究报告"}
                </a>
              ))}
            </div>
            {job.review && (
              <details className="mt-1">
                <summary className="cursor-pointer">
                  查看复核意见 · 未作科学验收
                </summary>
                {Object.entries(job.sampling ?? {}).map(([f, s]) => (
                  <p key={f}>
                    {f} · 抽样 {s.included}/{s.total}
                  </p>
                ))}
                <p className="mt-1 whitespace-pre-wrap">{job.review}</p>
              </details>
            )}
            {report && (
              <details className="mt-1">
                <summary className="cursor-pointer font-medium">
                  {report.changed} ·{" "}
                  {report.paired_n === null
                    ? "汇总对照"
                    : `${report.paired_n} 个配对样本`}
                </summary>
                <p className="my-2 text-muted-foreground">
                  {report.protocol} · {report.limitation} 仅描述性比较。
                </p>
                {report.frames && (
                  <ResearchReplay
                    frames={report.frames}
                    count={report.paired_n}
                    units={Object.fromEntries(
                      report.metrics.map((m) => [m.name, m.unit ?? ""])
                    )}
                    steps={[
                      {
                        step: "输入",
                        detail:
                          report.artifacts[2].path + " · " + report.protocol,
                      },
                      { step: "改动", detail: report.changed },
                      {
                        step: "输出",
                        detail:
                          report.artifacts[3].path +
                          " · " +
                          report.metrics
                            .map((m) => m.name + " " + fmt(m.delta))
                            .join(" / "),
                      },
                    ]}
                  />
                )}
                {report.events && (
                  <p>
                    新增报警窗 {report.events.extra_windows} · 新增覆盖{" "}
                    {report.events.new.length} · 提前{" "}
                    {Object.keys(report.events.earlier_hours).length} · 丢失{" "}
                    {report.events.lost.length}
                  </p>
                )}
                {report.checks && (
                  <details>
                    <summary className="cursor-pointer">
                      检查范围与剔除记录
                    </summary>
                    <p>未检查 · {report.checks.unchecked.join("、") || "无"}</p>
                    <p>
                      区间跨零 · 基线 {report.checks.uncertain_baseline} · 候选{" "}
                      {report.checks.uncertain_candidate}
                    </p>
                    {Object.entries(report.checks.excluded).map(([id, r]) => (
                      <p key={id}>
                        {id} · {r}
                      </p>
                    ))}
                  </details>
                )}
                {report.metrics.map((m) => (
                  <MetricRow
                    key={m.name}
                    metric={m}
                  />
                ))}
                <div className="flex flex-wrap gap-3">
                  {report.artifacts.map((a, i) => (
                    <a
                      className="underline underline-offset-2"
                      download
                      key={a.path}
                      href={workspaceFileUrl(a.path, true, threadId)}
                    >
                      {
                        [
                          "对照报告",
                          "指标与来源",
                          "基线快照",
                          "候选结果",
                          "同尺度差值图",
                        ][i]
                      }
                    </a>
                  ))}
                </div>
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}
