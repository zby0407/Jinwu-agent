import { useRef, useState } from "react";
import useSWR from "swr";
import { X } from "@/components/kubai-icons";
import {
  fetchDailyPapers, paperTime, recordStatus, refreshDailyPapers,
  updateDailyPaperPreferences, type DailyPaperPreferences,
} from "@/lib/dailyPapers";
import { DailyPaperSettings } from "./DailyPaperSettings";
import { DailyPaperRecords } from "./DailyPaperRecords";
import "./DailyPaperPushSettings.css";

export function DailyPaperPushSettings({
  topics, limit, disabled, onIssue,
}: {
  topics: string[];
  limit: number;
  disabled: boolean;
  onIssue: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const { data, error, mutate } = useSWR("/api/daily-papers", fetchDailyPapers, {
    revalidateOnMount: false,
    revalidateOnFocus: open,
    refreshInterval: open ? state => state?.running ? 3000 : 60000 : 0,
    shouldRetryOnError: false,
  });
  const last = data?.records?.[0];
  const pending = busy || !!data?.running;

  async function submit(value?: DailyPaperPreferences, refresh = true, retryId?: string) {
    if (pending) return false;
    setBusy(true);
    setNotice("");
    try {
      if (value && !refresh) {
        await mutate(await updateDailyPaperPreferences(value), false);
        setNotice("已保存推送设置");
      } else {
        const result = await refreshDailyPapers(retryId ? { retry_id: retryId } : value);
        await mutate(result, false);
        setSelected(result.record.id);
        setHistory(true);
      }
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "操作失败，请重试");
      void mutate();
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          void mutate();
          dialog.current?.showModal();
        }}
        className="rounded-lg border border-[var(--color-border,#e2e8f0)] px-2 py-1 text-xs hover:bg-[var(--papers-muted,#f1f5f9)]"
      >
        推送设置
      </button>
      <dialog
        ref={dialog}
        className="daily-paper-push"
        aria-label="推送设置"
        onClose={() => {
          setOpen(false);
          setHistory(false);
          setSelected(null);
          setNotice("");
        }}
      >
        <header className="dp-line">
          <h2>{history ? "推送记录" : "推送设置"}</h2>
          <button type="button" className="dp-end dp-link" onClick={() => { setHistory(!history); setNotice(""); }}>
            {history ? "返回设置" : "推送记录"}
          </button>
          <button type="button" aria-label="关闭推送设置" onClick={() => dialog.current?.close()}><X /></button>
        </header>
        {error && <p role="alert">读取失败。<button type="button" onClick={() => mutate()}>重试</button></p>}
        {notice && <p role="status">{notice}</p>}
        {open && data && (
          <>
            <div hidden={history} className="dp-content">
              <div className="dp-summary">
                <span>{data.next_run ? `下次 ${paperTime(data.next_run)}（北京时间）` : data.preferences.enabled ? "服务端未启用定时" : "已暂停自动推送"}</span>
                <span>{last ? `上次 ${paperTime(last.started_at)} · ${recordStatus[last.status]} · ${last.count} 篇` : "暂无推送记录"}</span>
              </div>
              <DailyPaperSettings
                preferences={{ ...data.preferences, topics, limit }}
                disabled={pending}
                onSave={submit}
              />
            </div>
            {history && (
              <DailyPaperRecords
                records={data.records}
                issues={data.issues}
                recordId={selected}
                disabled={pending}
                onSelect={setSelected}
                onRetry={id => submit(undefined, true, id)}
                onIssue={id => { dialog.current?.close(); onIssue(id); }}
              />
            )}
          </>
        )}
      </dialog>
    </>
  );
}
