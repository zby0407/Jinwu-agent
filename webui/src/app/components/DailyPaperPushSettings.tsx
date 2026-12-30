import { useRef, useState } from "react";
import useSWR from "swr";
import { ChevronLeft, History, Sliders, X } from "@/components/kubai-icons";
import {
  fetchDailyPapers, refreshDailyPapers,
  updateDailyPaperPreferences, type DailyPaperPreferences,
} from "@/lib/dailyPapers";
import { DailyPaperSettings } from "./DailyPaperSettings";
import { DailyPaperRecords } from "./DailyPaperRecords";
import "./DailyPaperPushSettings.css";

export function DailyPaperPushSettings({
  disabled, onIssue,
}: {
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
    revalidateOnReconnect: open,
    refreshInterval: open ? state => state?.running ? 3000 : 60000 : 0,
    shouldRetryOnError: false,
  });
  const pending = busy || !!data?.running;

  async function submit(value?: DailyPaperPreferences, refresh = true, retryId?: string) {
    if (pending) return false;
    setBusy(true);
    setNotice("");
    try {
      if (value && !refresh) {
        await mutate(await updateDailyPaperPreferences(value), false);
      } else {
        const result = await refreshDailyPapers(retryId ? { retry_id: retryId } : value);
        await mutate(result, false);
        if (dialog.current?.open) {
          if (result.issue && !retryId) onIssue(result.issue.id);
          setSelected(result.record.id);
          setHistory(true);
        }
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
        disabled={disabled || busy}
        onClick={() => {
          setOpen(true);
          setNotice("");
          void mutate();
          dialog.current?.showModal();
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary,#475569)] transition-colors hover:bg-[var(--papers-muted,#f1f5f9)] disabled:opacity-50"
      >
        <Sliders className="size-3.5" aria-hidden="true" />
        研究主题
      </button>
      <dialog
        ref={dialog}
        className="daily-paper-push"
        aria-labelledby="dp-title"
        onClose={() => {
          setOpen(false);
          setHistory(false);
          setSelected(null);
        }}
      >
        <div className="dp-line dp-header">
          <h2 id="dp-title" className="dp-line">
            {history ? <History /> : <Sliders />}
            {history ? "推送记录" : "研究主题"}
          </h2>
          <button type="button" className="dp-end" onClick={() => { setHistory(!history); setNotice(""); }}>
            {history ? <><ChevronLeft />返回设置</> : <><History />推送记录</>}
          </button>
          <button type="button" aria-label="关闭研究主题" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {error && <p role="alert">读取失败。<button type="button" onClick={() => mutate()}>重试</button></p>}
        {open && !data && !error && <p role="status">正在加载研究主题…</p>}
        {notice && <p role="alert" data-result="failed">{notice}</p>}
        {open && data && (
          <>
            <div hidden={history} className="dp-content">
              <DailyPaperSettings
                state={data}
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
