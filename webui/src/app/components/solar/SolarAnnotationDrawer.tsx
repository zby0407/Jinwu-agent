"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Database,
  Loader2,
  Pencil,
  PencilLine,
  Plus,
  Sparkles,
  Star,
  Trash2,
  X,
} from "@/components/kubai-icons";
import {
  addSolarAnnotation,
  buildBookmarkResearchPrompt,
  makeRecordKey,
  deleteSolarAnnotation,
  updateSolarAnnotation,
  updateSolarBookmark,
  upsertSolarBookmark,
  type CreateBookmarkInput,
  type SolarObservationBookmark,
  type SolarResearchDataset,
} from "@/lib/solarCollections";
import type { ResearchDraft } from "@/lib/solarData";
import type { SolarTelemetryResponse } from "@/lib/solarMonitor";
import { SolarInterpretationPanel } from "./SolarInterpretationPanel";

export type SolarAnnotationDrawerProps = {
  target: CreateBookmarkInput;
  live?: SolarTelemetryResponse["live"];
  existingBookmark: SolarObservationBookmark | null;
  datasets: SolarResearchDataset[];
  onClose: () => void;
  onSaved: (bookmark: SolarObservationBookmark) => void;
  onAddToDataset: (datasetId: string, bookmarkId: string) => Promise<void>;
  onCreateDatasetFromBookmark: (bookmarkId: string) => void;
  onAskJinwu?: (draft: ResearchDraft) => void;
};

type Entry = { id: string | null; text: string; updated_at?: string };

export function SolarAnnotationDrawer({
  target,
  existingBookmark: bookmark,
  live,
  onAskJinwu,
  datasets,
  onClose,
  onSaved,
  onAddToDataset,
  onCreateDatasetFromBookmark,
}: SolarAnnotationDrawerProps) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState<string | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [datasetId, setDatasetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const text = draft.trim();
  const changed = text !== (editing?.text.trim() ?? "");
  const entries: Entry[] = [...(bookmark?.annotations ?? [])].reverse();
  if (bookmark?.note.trim()) entries.push({ id: null, text: bookmark.note });
  const available = datasets.filter((ds) => !bookmark || !ds.bookmark_ids.includes(bookmark.id));
  const selected = available.find((ds) => ds.id === datasetId) ?? available[0];
  const joined = datasets.length - available.length;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  const ensureBookmark = async () => {
    if (bookmark) return bookmark;
    const saved = await upsertSolarBookmark(target);
    onSaved(saved);
    return saved;
  };

  const edit = (entry: Entry | null) => {
    setEditing(entry);
    setDraft(entry?.text ?? "");
    setError("");
    editor.current?.focus();
  };

  const save = async () => {
    if (!text || !changed || busy) return;
    await run(async () => {
      const record = await ensureBookmark();
      if (!editing) {
        onSaved(await addSolarAnnotation(record.id, { text }));
      } else if (editing.id === null) {
        onSaved(await updateSolarBookmark(record.id, { note: text }));
      } else {
        onSaved(await updateSolarAnnotation(record.id, editing.id, { text }));
      }
      edit(null);
      toast.success("批注已保存");
    });
  };

  const remove = (entry: Entry) => {
    if (!bookmark || !window.confirm("删除这条批注？")) return;
    void run(async () => {
      onSaved(
        entry.id === null
          ? await updateSolarBookmark(bookmark.id, { note: "" })
          : await deleteSolarAnnotation(bookmark.id, entry.id)
      );
    });
  };

  const close = () => {
    if (!busy && (!changed || window.confirm("批注尚未保存，放弃这次修改？"))) onClose();
  };

  const saveReading = async (text: string) => {
    setBusy(true);
    try {
      const record = await ensureBookmark();
      onSaved(await addSolarAnnotation(record.id, { text }));
      setDraft("");
      toast.success("金乌解读已保存为批注");
    } finally {
      setBusy(false);
    }
  };

  const handleAskJinwu = () => {
    if (!onAskJinwu) return;
    const synthetic: SolarObservationBookmark = bookmark ?? {
      id: "draft",
      record_key: target.record_key || makeRecordKey(target),
      record_type: target.record_type,
      date: target.date,
      title: target.title,
      region: target.region ?? null,
      instrument: target.instrument ?? null,
      coronal_hole: target.coronal_hole ?? null,
      event_id: target.event_id ?? null,
      asset: target.asset ?? null,
      metadata: target.metadata ?? {},
      note: target.note ?? "",
      tags: target.tags ?? [],
      annotations: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    onAskJinwu(buildBookmarkResearchPrompt(synthetic, live));
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="sm-drawer-backdrop">
          <Dialog.Content
            className="sm-drawer text-foreground"
            onEscapeKeyDown={(event) => event.stopPropagation()}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              editor.current?.focus();
            }}
          >
            <header className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--canvas-bg)] px-5 pb-1 pt-4">
              {question === null ? (
                <PencilLine
                  className="size-4"
                  aria-hidden="true"
                />
              ) : (
                <button
                  type="button"
                  aria-label="返回批注"
                  className="-ml-1 rounded-md p-1 hover:bg-muted"
                  disabled={busy}
                  onClick={() => setQuestion(null)}
                >
                  <ArrowLeft className="size-4" />
                </button>
              )}
              <Dialog.Title className="flex flex-1 items-center gap-1.5 text-base font-semibold">
                {question !== null && (
                  <Sparkles
                    className="size-4 text-sky-600 dark:text-sky-300"
                    aria-hidden="true"
                  />
                )}
                {question === null ? "观测记录收藏与批注" : "金乌解读"}
              </Dialog.Title>
              {bookmark && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Star
                    className="size-3.5 fill-amber-400 text-amber-500"
                    aria-hidden="true"
                  />
                  已收藏
                </span>
              )}
              <Dialog.Close
                aria-label="关闭批注"
                disabled={busy}
                className="-mr-1.5 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </Dialog.Close>
            </header>
            <Dialog.Description className="px-5 pb-4 text-xs leading-5 text-muted-foreground">
              {target.title}
            </Dialog.Description>

            {question !== null ? (
              <SolarInterpretationPanel
                target={target}
                initialQuestion={question}
                notes={[bookmark?.note, ...(bookmark?.annotations ?? []).map((item) => item.text)]
                  .filter(Boolean)
                  .join("\n")}
                onSave={saveReading}
                onBack={() => setQuestion(null)}
              />
            ) : (
              <>
                <div className="mx-5 rounded-xl border border-border bg-background shadow-xs focus-within:border-sky-600/50 focus-within:ring-2 focus-within:ring-sky-500/10">
                  <textarea
                    ref={editor}
                    aria-label={editing ? "编辑批注内容" : "新增批注内容"}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        (event.metaKey || event.ctrlKey) &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void save();
                      }
                    }}
                    readOnly={busy}
                    rows={4}
                    placeholder="写下观察、想法，或直接提问…"
                    className="block max-h-56 min-h-20 w-full resize-none bg-transparent px-3.5 py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground/75"
                  />
                  <div className="flex items-center justify-between gap-2 p-2">
                    {editing ? (
                      <button
                        type="button"
                        className="sm-key"
                        disabled={busy}
                        onClick={() => edit(null)}
                      >
                        取消编辑
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-500/10 dark:text-sky-300"
                        title="在这里核对观测资料并解读，不会自动保存"
                        onClick={() => {
                          setError("");
                          setQuestion(text);
                        }}
                      >
                        <Sparkles
                          className="size-3.5"
                          aria-hidden="true"
                        />
                        {text ? "问金乌" : "让金乌分析"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="sm-key sm-key-primary ml-auto"
                      disabled={busy || !text || !changed}
                      onClick={() => void save()}
                      title="⌘ / Ctrl + Enter"
                    >
                      {busy ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Check className="size-3.5" />
                      )}
                      {editing ? "保存修改" : "添加批注"}
                    </button>
                  </div>
                </div>
                {onAskJinwu && (
                  <div className="mx-5 mt-2">
                    <button
                      type="button"
                      className="sm-key text-xs"
                      disabled={busy || changed}
                      onClick={handleAskJinwu}
                      title={changed ? "请先保存批注" : "将观测记录和批注带到科研对话"}
                    >
                      使用金乌分析此记录
                    </button>
                  </div>
                )}
                {!bookmark && (
                  <p className="px-5 pt-2 text-xs text-muted-foreground">
                    保存批注时会同时收藏这条观测。
                  </p>
                )}
                {error && (
                  <p
                    role="alert"
                    className="px-5 pt-3 text-sm text-rose-600 dark:text-rose-400"
                  >
                    {error}
                  </p>
                )}

                {entries.length > 0 && (
                  <section className="px-5 pt-5">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      {entries.length} 条批注
                    </h3>
                    <ul className="divide-y divide-border/70">
                      {entries.map((entry) => (
                        <li
                          key={entry.id ?? "note"}
                          className="pb-2 pt-3"
                        >
                          <p className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">
                            {entry.text}
                          </p>
                          <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                            {entry.updated_at ? (
                              <time dateTime={entry.updated_at}>
                                {new Date(entry.updated_at).toLocaleString("zh-CN", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </time>
                            ) : (
                              "备注"
                            )}
                            <button
                              type="button"
                              aria-label="编辑批注"
                              disabled={busy || !!editing || !!text}
                              onClick={() => edit(entry)}
                              className="ml-auto rounded-md p-1.5 hover:bg-muted hover:text-foreground disabled:opacity-40"
                            >
                              <Pencil className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="删除批注"
                              disabled={busy || !!editing}
                              onClick={() => remove(entry)}
                              className="rounded-md p-1.5 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <details className="group mt-4 border-t border-border/70 px-5 text-xs">
                  <summary className="flex cursor-pointer list-none items-center gap-2 py-4 font-medium [&::-webkit-details-marker]:hidden">
                    <Database
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    科研数据集
                    {joined > 0 && (
                      <span className="text-muted-foreground">已加入 {joined} 个</span>
                    )}
                    <ChevronDown className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
                  </summary>
                  <div className="space-y-2 pb-4">
                    {changed && (
                      <p className="text-muted-foreground">请先保存批注，再加入数据集。</p>
                    )}
                    {selected && (
                      <div className="flex gap-2">
                        <select
                          value={selected.id}
                          onChange={(event) => setDatasetId(event.target.value)}
                          aria-label="选择目标科研数据集"
                          className="sm-input min-w-0 flex-1 px-2"
                        >
                          {available.map((ds) => (
                            <option
                              key={ds.id}
                              value={ds.id}
                            >
                              {ds.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="sm-key"
                          disabled={busy || changed}
                          onClick={() =>
                            void run(async () => {
                              const record = await ensureBookmark();
                              await onAddToDataset(selected.id, record.id);
                            })
                          }
                        >
                          加入数据集
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      className="sm-key w-full"
                      disabled={busy || changed}
                      onClick={() =>
                        void run(async () => {
                          const record = await ensureBookmark();
                          onCreateDatasetFromBookmark(record.id);
                        })
                      }
                    >
                      <Plus className="size-3.5" />
                      用这条观测新建数据集
                    </button>
                  </div>
                </details>
              </>
            )}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
