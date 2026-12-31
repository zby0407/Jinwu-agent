"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  FileText,
  MessageSquare,
  Paperclip,
  Sparkles,
  User,
  X,
  ExternalLink,
  Upload,
} from "@/components/kubai-icons";
import type { ProjectHomeData } from "@/lib/projectHome";
import { fetchBoard, type BoardAuthor, type BoardData } from "@/lib/whiteboard";
import type { Box } from "./CommentLayer";
import {
  authorship,
  isComment,
  commentTargets,
  type Reference,
  type Draft,
} from "./annotations";
import styles from "./board.module.css";

type Mode = "note" | "file" | "thread";
export function Composer({
  project,
  initialMode,
  targets,
  close,
  discussion,
  add,
}: {
  project: string;
  initialMode: Mode;
  discussion?: {
    anchor?: Box;
    history: ExcalidrawElement[];
    board: BoardData;
    remove: (id: string) => void;
    missing: boolean;
  };
  targets: string[];
  close: () => void;
  add: (draft: Draft) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState(initialMode);
  const [text, setText] = useState("");
  const [data, setData] = useState<ProjectHomeData>();
  const [reference, setReference] = useState<Reference>();
  const [file, setFile] = useState<File>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = "/be/api/projects/" + encodeURIComponent(project);

  const anchor = discussion?.anchor;
  useLayoutEffect(() => {
    if (!anchor) return;
    const el = dialog.current!;
    const place = () => {
      const { left, right, top, bottom } = anchor;
      const w = el.offsetWidth,
        h = el.offsetHeight;
      const maxX = window.innerWidth - w - 12,
        maxY = window.innerHeight - h - 12;
      let x = right + 18,
        y = top - 12;
      if (x > maxX) {
        if (left - w - 18 >= 12) x = left - w - 18;
        else {
          x = (left + right - w) / 2;
          y = bottom + 16 <= maxY ? bottom + 16 : top - h - 16;
          if (y < 8) y = bottom + 16;
        }
      }
      el.style.left = Math.max(12, Math.min(x, maxX)) + "px";
      el.style.top = Math.max(10, Math.min(y, maxY)) + "px";
    };
    const resize = new ResizeObserver(place);
    resize.observe(el);
    place();
    return () => resize.disconnect();
  }, [anchor]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const list = messages.current;
    if (list && (discussion?.history.length ?? 0) > 1)
      list.scrollTop = list.scrollHeight;
  }, [discussion?.history.length]);
  useEffect(() => {
    if (mode === "note" || data) return;
    const controller = new AbortController();
    fetchBoard(base + "/home", { signal: controller.signal })
      .then((r) => r.json())
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [mode, data, base]);

  const options: Reference[] =
    mode === "file"
      ? (data?.project_files ?? []).map((f) => ({
          kind: "file",
          name: f.name,
          path: f.path,
        }))
      : (data?.threads ?? []).map((t) => ({
          kind: "thread",
          name: t.title,
          threadId: t.id,
        }));
  const matches = options.filter((o) =>
    o.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const canAdd =
    mode === "note" ? Boolean(text.trim()) : Boolean(file || reference);
  const submit = async () => {
    if (busy || !canAdd || discussion?.missing) return;
    setBusy(true);
    setError("");
    try {
      let ref = reference;
      if (file) {
        if (file.size > 20 * 1024 * 1024)
          throw new Error("单个文件不能超过 20 MB。");
        const response = await fetchBoard(
          base + "/whiteboard/files?name=" + encodeURIComponent(file.name),
          {
            method: "PUT",
            body: file,
            headers: { "Content-Type": "application/octet-stream" },
          }
        );
        ref = { kind: "file", ...(await response.json()) };
      }
      add({ text: text.trim(), reference: ref, targetIds: targets });
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法添加到白板。");
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label={discussion ? "选区批注" : "添加到白板"}
      className={[
        styles.composer,
        discussion && styles.discussion,
        anchor && styles.anchored,
      ]
        .filter(Boolean)
        .join(" ")}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      {discussion && (
        <>
          <div className={styles.heading}>
            <strong>已选 {targets.length} 个元素</strong>
            <small>{authorship(discussion.board, targets)}</small>
            <button
              className={styles.close}
              aria-label="关闭"
              disabled={busy}
              onClick={close}
            >
              <X size={17} />
            </button>
          </div>
          {discussion.missing && (
            <p className={styles.error}>选区中的元素已删除，请重新选择。</p>
          )}
          {!!discussion.history.length && (
            <div
              ref={messages}
              className={styles.thread}
            >
              {discussion.history.map((el) => {
                const meta = el.customData?.jw;
                const receipt = discussion.board.deliveries?.[el.id];
                const time =
                  typeof meta?.createdAt === "number"
                    ? new Date(meta.createdAt)
                    : el.updated
                    ? new Date(el.updated)
                    : null;
                return (
                  <article key={el.id}>
                    <small>
                      {authorship(discussion.board, [el.id])}
                      {time &&
                        " · " +
                          time.toLocaleString("zh-CN", {
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                      {receipt ? (
                        <a
                          className={styles.sent}
                          href={
                            "/?threadId=" + encodeURIComponent(receipt.threadId)
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          已发送 ↗
                        </a>
                      ) : (
                        discussion.board.attribution?.[el.id]?.createdBy ===
                          "human" && (
                          <button
                            type="button"
                            onClick={() => discussion.remove(el.id)}
                          >
                            撤回
                          </button>
                        )
                      )}
                    </small>
                    {el.type === "text" && <p>{el.text}</p>}
                    {el.link &&
                      /^\/(?:\?threadId=|be\/api\/projects\/)/.test(
                        el.link
                      ) && (
                        <a
                          href={el.link}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {meta?.kind === "file" ? "下载文件" : "打开会话"}
                        </a>
                      )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
      <div className={styles.tabs}>
        {(["note", "file", "thread"] as const)
          .filter((tab) => discussion || tab !== "note")
          .map((tab) => (
            <button
              key={tab}
              disabled={busy}
              aria-pressed={mode === tab}
              onClick={() => {
                if (mode === tab) return;
                setMode(tab);
                setFile(undefined);
                setReference(undefined);
                setError("");
                setQuery("");
              }}
            >
              {{ note: "批注", file: "文件", thread: "会话" }[tab]}
            </button>
          ))}
        {!discussion && (
          <button
            className={styles.close}
            aria-label="关闭"
            disabled={busy}
            onClick={close}
          >
            <X size={17} />
          </button>
        )}
      </div>
      {mode !== "note" && (
        <>
          {mode === "file" && (
            <label className={styles.upload}>
              <Upload size={16} />
              {file?.name ?? "从电脑上传到课题文件（≤ 20 MB）"}
              <input
                type="file"
                aria-label="上传文件"
                disabled={busy}
                className="sr-only"
                onChange={(e) => {
                  setFile(e.target.files?.[0]);
                  setReference(undefined);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          {options.length > 5 && (
            <input
              className={styles.search}
              aria-label="查找"
              placeholder={mode === "file" ? "查找课题文件" : "查找课题会话"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <div className={styles.options}>
            {matches.map((item) => {
              const key = item.kind === "file" ? item.path : item.threadId;
              return (
                <button
                  key={key}
                  aria-pressed={
                    reference?.kind === item.kind &&
                    (reference.kind === "file"
                      ? reference.path
                      : reference.threadId) === key
                  }
                  title={key}
                  disabled={busy}
                  onClick={() => {
                    setReference(item);
                    setFile(undefined);
                  }}
                >
                  {item.kind === "file" ? (
                    <FileText size={16} />
                  ) : (
                    <MessageSquare size={16} />
                  )}
                  <span>{item.name}</span>
                </button>
              );
            })}
            {!matches.length && !error && (
              <p>
                {!data
                  ? "正在加载…"
                  : query
                  ? "没有匹配项"
                  : mode === "file"
                  ? "还没有课题文件"
                  : "还没有课题会话。在此课题中开始对话后，可在这里引用。"}
              </p>
            )}
          </div>
        </>
      )}
      <textarea
        aria-label="批注内容"
        autoFocus={mode === "note"}
        disabled={busy}
        rows={mode === "note" ? 3 : 2}
        placeholder={
          mode === "note"
            ? discussion?.history.length
              ? "回复这组批注…"
              : "写下你的想法、疑问或观察…"
            : "补充说明（可选）"
        }
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (
            (e.ctrlKey || e.metaKey) &&
            e.key === "Enter" &&
            !e.nativeEvent.isComposing
          )
            void submit();
        }}
      />
      {error && (
        <p
          role="alert"
          className={styles.error}
        >
          {error}
        </p>
      )}
      <footer>
        <small>
          {discussion
            ? "保存后可在下方一起发送"
            : targets.length
            ? `关联选中的 ${targets.length} 个元素`
            : "放到画布后可拖动"}
        </small>
        <button
          className={styles.primary}
          disabled={!canAdd || busy || discussion?.missing}
          onClick={() => void submit()}
        >
          {busy
            ? "添加中…"
            : discussion
            ? discussion.history.length
              ? "回复"
              : "保存批注"
            : targets.length
            ? "放在选区旁"
            : "选择位置"}
        </button>
      </footer>
    </dialog>
  );
}

const shapeNames: Record<string, string> = {
  freedraw: "手绘",
  ellipse: "椭圆",
  rectangle: "矩形",
  diamond: "菱形",
  arrow: "箭头",
  line: "线条",
  image: "图片",
  frame: "画框",
};
function title(el: ExcalidrawElement) {
  return el.type === "text" ? el.text : shapeNames[el.type] ?? el.type;
}

export function Contributors({
  data,
  api,
  openComments,
  close,
}: {
  data: BoardData;
  api: ExcalidrawImperativeAPI;
  openComments: (ids: string[]) => void;
  close: () => void;
}) {
  const [filter, setFilter] = useState<BoardAuthor | "all" | "notes">("all");
  const marks = data.elements
    .filter(
      (el) =>
        filter === "all" ||
        (filter === "notes"
          ? el.customData?.jw
          : data.attribution?.[el.id]?.createdBy === filter)
    )
    .sort(
      (a, b) =>
        (data.attribution?.[b.id]?.editedRevision ?? 0) -
        (data.attribution?.[a.id]?.editedRevision ?? 0)
    );
  const reveal = (ids: string[]) => {
    const targets = api.getSceneElements().filter((el) => ids.includes(el.id));
    if (!targets.length) return;
    api.setActiveTool({ type: "selection" });
    api.updateScene({
      appState: {
        selectedElementIds: Object.fromEntries(
          targets.map((el) => [el.id, true])
        ),
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    api.scrollToContent(targets, { animate: true });
    close();
  };
  return (
    <aside
      className={styles.contributors}
      aria-label="白板来源"
    >
      <div className={styles.heading}>
        <strong>白板来源</strong>
        <button
          aria-label="关闭来源"
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      <div className={styles.tabs}>
        {(["all", "notes", "human", "agent"] as const).map((key) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {
              { all: "全部", notes: "批注与附件", human: "我", agent: "金乌" }[
                key
              ]
            }
          </button>
        ))}
      </div>
      <div className={styles.entries}>
        {!marks.length && <p>还没有这类内容</p>}
        {marks.map((el) => {
          const creator = data.attribution?.[el.id]?.createdBy;
          const info = el.customData?.jw;
          const targetIds = Array.isArray(info?.targetIds)
            ? info.targetIds.filter((id: string) =>
                data.elements.some((item) => item.id === id)
              )
            : [];
          return (
            <div
              key={el.id}
              className={styles.entry}
            >
              <button
                className={styles.jump}
                onClick={() => {
                  if (!isComment(el)) return reveal([el.id]);
                  const ids = commentTargets(el);
                  const related = api
                    .getSceneElements()
                    .filter((item) => ids.includes(item.id));
                  if (related.length) api.scrollToContent(related);
                  close();
                  openComments(ids);
                }}
                title="在画布中定位"
              >
                {creator === "agent" ? (
                  <Sparkles size={15} />
                ) : creator === "human" ? (
                  <User size={15} />
                ) : (
                  <FileText size={15} />
                )}
                <span>
                  <small>
                    {authorship(data, [el.id])}
                    {el.updated > 0 &&
                      " · " +
                        new Date(el.updated).toLocaleString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                  </small>
                  <span>{title(el)}</span>
                </span>
              </button>
              {targetIds.length > 0 && (
                <button
                  aria-label="定位批注对象"
                  title="定位批注对象"
                  onClick={() => reveal(targetIds)}
                >
                  <Paperclip size={15} />
                </button>
              )}
              {info &&
                el.link &&
                /^\/(?:\?threadId=|be\/api\/projects\/)/.test(el.link) && (
                  <a
                    href={el.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="打开引用"
                    title="打开引用"
                  >
                    <ExternalLink size={15} />
                  </a>
                )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
