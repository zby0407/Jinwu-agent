"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Loader2,
  MessageSquare,
  PencilLine,
  Send,
} from "@/components/kubai-icons";
import {
  interpretSolarRecord,
  type CreateBookmarkInput,
  type SolarInterpretation,
} from "@/lib/solarCollections";
import { safeExternalUrl } from "@/lib/solarMonitor";

type Turn = SolarInterpretation & { question: string };

function asNote(turn: Turn, initialQuestion: string): string {
  return [
    ...(initialQuestion && initialQuestion !== turn.question
      ? [`最初的问题：${initialQuestion}`]
      : []),
    turn.question ? `问金乌：${turn.question}` : "金乌解读",
    `看到了什么：${turn.observation}`,
    `发生了什么变化：${turn.change}`,
    `依据与限制：${turn.uncertainty}`,
    ...turn.sources.map((s) => `${s.label} · ${s.time}\n${s.detail}\n${s.url}`),
  ].join("\n\n");
}

function Evidence({ sources }: { sources: SolarInterpretation["sources"] }) {
  return (
    <ul className="divide-y divide-border/70 rounded-xl border border-border/70 bg-muted/30">
      {sources.map((source, index) => (
        <li
          key={source.url + source.time}
          className="px-3 py-2.5 text-xs leading-5"
        >
          <div className="flex items-baseline gap-2">
            <span className="shrink-0 text-muted-foreground">{index ? "对照" : "本次"}</span>
            <a
              href={safeExternalUrl(source.url) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              title={source.detail}
              className="flex min-w-0 flex-1 items-center justify-between gap-1 font-medium text-sky-800 hover:underline dark:text-sky-300"
            >
              {source.label}
              <ArrowUpRight
                className="size-3.5 shrink-0"
                aria-hidden="true"
              />
            </a>
          </div>
          <div className="pl-8 tabular-nums text-muted-foreground">{source.time}</div>
          {!source.image && (
            <details className="pl-8 text-muted-foreground">
              <summary className="cursor-pointer">查看数据</summary>
              <p className="whitespace-pre-line">{source.detail}</p>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export function SolarInterpretationPanel({
  target,
  initialQuestion,
  notes,
  onSave,
  onBack,
}: {
  target: CreateBookmarkInput;
  initialQuestion: string;
  notes: string;
  onSave: (text: string) => Promise<void>;
  onBack: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [request, setRequest] = useState({ target, notes, question: initialQuestion, history: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const current = turns.at(-1);
  const question = loading || error ? request.question : current?.question;

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        const result = await interpretSolarRecord(
          request.target,
          request.question,
          request.notes,
          request.history,
          controller.signal
        );
        if (controller.signal.aborted) return;
        setTurns((prev) => [...prev, { ...result, question: request.question }]);
        setSaved(false);
        setFollowUp(null);
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "未能完成解读。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);

  useEffect(() => {
    panel.current?.closest(".sm-drawer")?.scrollTo({ top: 0 });
  }, [loading]);

  const ask = (question: string) => {
    setLoading(true);
    setError("");
    setSaveError("");
    const history = turns
      .slice(-3)
      .map((turn) => [turn.question, turn.observation, turn.change, turn.uncertainty].join("\n"))
      .join("\n\n");
    setRequest({ target, notes, question, history });
  };

  const cancel = () => {
    pending.current?.abort();
    if (!current) return onBack();
    setLoading(false);
  };

  const save = async () => {
    if (!current || saving || saved) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(asNote(current, initialQuestion));
      setSaved(true);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "未能保存批注。");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={panel}
      className="space-y-4 px-5 text-sm leading-6 [overflow-wrap:anywhere]"
    >
      {question && (
        <p className="whitespace-pre-wrap rounded-xl bg-sky-500/[0.07] px-3 py-2 text-sky-950 dark:text-sky-100">
          {question}
        </p>
      )}
      {loading ? (
        <div
          role="status"
          className="flex items-center gap-2 py-4 text-muted-foreground"
        >
          <Loader2
            className="size-4 shrink-0 animate-spin"
            aria-hidden="true"
          />
          正在核对本次观测和前一天的资料…
          <button
            type="button"
            className="sm-key ml-auto"
            onClick={cancel}
          >
            取消
          </button>
        </div>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <div className="flex justify-end gap-2 pb-5">
            <button
              type="button"
              className="sm-key"
              onClick={current ? () => setError("") : onBack}
            >
              {current ? "返回上次解读" : "返回批注"}
            </button>
            <button
              type="button"
              className="sm-key sm-key-primary"
              onClick={() => ask(request.question)}
            >
              重试
            </button>
          </div>
        </>
      ) : (
        current && (
          <>
            {turns.length > 1 && (
              <details className="text-xs leading-5 text-muted-foreground">
                <summary className="cursor-pointer">之前的解读（{turns.length - 1}）</summary>
                {turns.slice(0, -1).map((turn, i) => (
                  <div
                    className="space-y-1 border-b border-border py-2"
                    key={i}
                  >
                    <p className="font-medium text-foreground">{turn.question || "观测解读"}</p>
                    <p>{turn.observation}</p>
                    <p>{turn.change}</p>
                    <p>{turn.uncertainty}</p>
                    <Evidence sources={turn.sources} />
                  </div>
                ))}
              </details>
            )}
            <section
              aria-live="polite"
              className="space-y-3"
            >
              <div>
                <h3 className="mb-1 font-semibold">看到了什么</h3>
                <p>{current.observation}</p>
              </div>
              <div>
                <h3 className="mb-1 font-semibold">发生了什么变化</h3>
                <p>{current.change}</p>
              </div>
              <div className="space-y-2">
                <h3 className="font-semibold">依据是什么</h3>
                <Evidence sources={current.sources} />
                <p className="text-xs leading-5 text-muted-foreground">{current.uncertainty}</p>
              </div>
            </section>
            {saveError && (
              <p
                role="alert"
                className="text-rose-600"
              >
                {saveError}
              </p>
            )}
            {followUp === null ? (
              <div className="sticky bottom-0 flex flex-wrap justify-between gap-2 border-t border-border bg-[var(--canvas-bg)] pb-5 pt-4">
                <button
                  type="button"
                  disabled={saving}
                  className="sm-key"
                  onClick={() => setFollowUp("")}
                >
                  <MessageSquare className="size-3.5" />
                  继续追问
                </button>
                <button
                  type="button"
                  className="sm-key sm-key-primary"
                  disabled={saving || saved}
                  onClick={() => void save()}
                >
                  {saved ? <Check className="size-3.5" /> : <PencilLine className="size-3.5" />}
                  {saved ? "已保存为批注" : saving ? "正在保存…" : "保存为批注"}
                </button>
              </div>
            ) : (
              <form
                className="mb-5 rounded-xl border border-border p-2 focus-within:border-sky-500/60"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (followUp.trim()) ask(followUp.trim());
                }}
              >
                <textarea
                  autoFocus
                  rows={2}
                  maxLength={2000}
                  aria-label="追问内容"
                  placeholder="继续问这条观测…"
                  className="w-full resize-none bg-transparent p-1 text-sm outline-none"
                  value={followUp}
                  onChange={(event) => setFollowUp(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="sm-key"
                    onClick={() => setFollowUp(null)}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="sm-key sm-key-primary"
                    disabled={!followUp.trim()}
                  >
                    <Send className="size-3.5" />
                    发送追问
                  </button>
                </div>
              </form>
            )}
          </>
        )
      )}
    </div>
  );
}
