import { useEffect, useRef } from "react";
import { ChevronDown, ExternalLink, RotateCw } from "@/components/kubai-icons";
import { paperTime, recordStatus, type DailyPaperIssue, type DailyPaperRecord } from "@/lib/dailyPapers";

const triggerLabels = { manual: "手动拉取", scheduled: "定时推送", catchup: "补推" };

export function DailyPaperRecords({
  records, issues, recordId, disabled, onSelect, onRetry, onIssue,
}: {
  records: DailyPaperRecord[];
  issues: DailyPaperIssue[];
  recordId: string | null;
  disabled: boolean;
  onSelect: (id: string | null) => void;
  onRetry: (id: string) => void;
  onIssue: (id: string) => void;
}) {
  const selected = useRef<HTMLLIElement>(null);
  const missing = recordId && !records.some(record => record.id === recordId);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "start" });
  }, [recordId, missing]);

  return (
    <div className="dp-scroll dp-records">
      <p className="dp-secondary">最近 100 次推送 · 北京时间</p>
      {missing && (
        <p role="status">
          未找到这条推送记录，可能已超出保留范围。
          <button type="button" className="dp-link" onClick={() => onSelect(null)}>关闭</button>
        </p>
      )}
      {!records.length && <p className="dp-empty">暂无推送记录</p>}
      <ol>
        {records.map(record => {
          const expanded = record.id === recordId;
          const prefs = record.preferences;
          const issue = issues.find(item => item.id === record.issue_id);
          return (
            <li key={record.id} ref={expanded ? selected : null}>
              <button
                type="button"
                className="dp-record-heading"
                aria-expanded={expanded}
                onClick={() => onSelect(expanded ? null : record.id)}
              >
                <span>
                  <time dateTime={record.started_at}>{paperTime(record.started_at)}</time>
                  <span className="dp-secondary">{triggerLabels[record.trigger]}</span>
                </span>
                <span className="dp-end">
                  <span data-result={record.status}>{recordStatus[record.status]}</span>
                  <span className="dp-secondary">{record.count} 篇</span>
                </span>
                <ChevronDown />
              </button>
              {expanded && (
                <div className="dp-record-detail">
                  <dl>
                    <dt>完成时间</dt>
                    <dd>{record.finished_at ? paperTime(record.finished_at) : "尚未完成"}</dd>
                    <dt>来源</dt>
                    <dd>{record.sources.map(source => source === "arxiv" ? "arXiv" : source === "openalex" ? "OpenAlex" : source).join("、") || "—"}</dd>
                    {record.kb_sync && (record.count > 0 || record.kb_sync.synced > 0) && (
                      <>
                        <dt>文献库</dt>
                        <dd>新增 {record.kb_sync.synced} 篇{record.kb_sync.skipped > 0 && ` · 跳过 ${record.kb_sync.skipped} 篇`}</dd>
                      </>
                    )}
                    <dt>对应期次</dt>
                    <dd>
                      {issue ? (
                        <button className="dp-link" type="button" onClick={() => onIssue(issue.id)}>
                          查看 {issue.date} · {issue.papers.length} 篇
                        </button>
                      ) : record.issue_id ? `${record.issue_id}（期次已移除）` : "未生成期次"}
                    </dd>
                    {(record.errors.length > 0 || record.status === "empty" || record.status === "failed") && (
                      <>
                        <dt>原因</dt>
                        <dd data-result={record.status}>
                          {record.errors.length
                            ? record.errors.map((error, index) => <p key={index}>{error}</p>)
                            : record.status === "empty" ? "没有符合条件的新论文" : "推送失败，未返回详细信息"}
                        </dd>
                      </>
                    )}
                  </dl>
                  <h3>本次偏好</h3>
                  <dl>
                    <dt>期刊</dt>
                    <dd>{prefs.journals.join("、") || "不限"}</dd>
                    <dt>研究主题</dt>
                    <dd>{prefs.topics.join("、") || "未设置"}</dd>
                    <dt>高级查询</dt>
                    <dd>{prefs.journals.length > 0 && "已停用 "}{prefs.query || (prefs.journals.length ? "" : "未设置")}</dd>
                    <dt>排除词</dt>
                    <dd>{prefs.exclude.join("、") || "无"}</dd>
                    <dt>筛选</dt>
                    <dd>{prefs.days ? `近 ${prefs.days} 天` : "时间不限"} · 最多 {prefs.limit} 篇 · {prefs.deduplicate ? "历史去重" : "不去重"}</dd>
                    <dt>每日推送</dt>
                    <dd>{prefs.enabled ? "开启" : "暂停"} · {prefs.time}</dd>
                  </dl>
                  {record.papers.length > 0 && (
                    <>
                      <h3>本次论文 · {record.count} 篇</h3>
                      <ol className="dp-record-papers">
                        {record.papers.map(paper => (
                          <li key={paper.id}>
                            {paper.url ? (
                              <a href={paper.url} target="_blank" rel="noreferrer">
                                {paper.title} <ExternalLink />
                              </a>
                            ) : paper.title}
                            {paper.journal && <p className="dp-secondary">{paper.journal}</p>}
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                  {record.status !== "running" && (
                    <button
                      className="dp-link"
                      type="button"
                      disabled={disabled}
                      onClick={() => onRetry(record.id)}
                    >
                      <RotateCw /> 按原偏好重试
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
