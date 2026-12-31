"use client";

import { useEffect, useRef, useState } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  Check,
  ExternalLink,
  MessageSquareText,
  Send,
  X,
} from "@/components/kubai-icons";
import { codexFetch } from "@/lib/chatgpt";
import { fetchBoard, type BoardData, type Delivery } from "@/lib/whiteboard";
import type { ProjectHomeThread } from "@/lib/projectHome";
import { commentTargets, isComment } from "./annotations";
import styles from "./board.module.css";

interface Place {
  key: string;
  name: string;
  pending: ExcalidrawElement[];
  previous?: Delivery;
  missing: boolean;
}

function discussions(board: BoardData) {
  const places = new Map<string, Place>();
  const byId = new Map(board.elements.map((el) => [el.id, el]));
  for (const el of board.elements) {
    if (!isComment(el) || board.attribution?.[el.id]?.createdBy !== "human")
      continue;
    const targets = commentTargets(el);
    const key = JSON.stringify([...targets].sort());
    let place = places.get(key);
    if (!place) {
      const objects = targets.map((id) => byId.get(id));
      const text = objects.find((item) => item?.type === "text");
      const first = targets[0];
      place = {
        key,
        name:
          (text?.type === "text" ? text.text : "选区 " + first) +
          (targets.length > 1 ? " · 共 " + targets.length + " 个元素" : ""),
        missing: !targets.length || objects.some((item) => !item),
        pending: [],
      };
      places.set(key, place);
    }
    const receipt = board.deliveries?.[el.id];
    if (!receipt) place.pending.push(el);
    else if (!place.previous || place.previous.sentAt < receipt.sentAt)
      place.previous = receipt;
  }
  return [...places.values()].filter((place) => place.pending.length);
}

type DispatchProps = {
  board: BoardData;
  project: string;
  ready: boolean;
  acknowledge: (ids: string[], receipt: Delivery) => void;
};

export function Dispatch(props: DispatchProps) {
  const { board } = props;
  const [open, setOpen] = useState(false);
  const places = discussions(board);
  const recent = Object.values(board.deliveries ?? {}).sort(
    (a, b) => b.sentAt - a.sentAt
  )[0];
  if (!places.length && !recent) return null;
  return (
    <>
      <div className={styles.dispatchBar}>
        {places.length > 0 ? (
          <>
            <MessageSquareText
              size={16}
              variant="outline"
            />
            <span>{places.length} 处待发送</span>
            <button onClick={() => setOpen(true)}>
              <Send
                size={14}
                variant="outline"
              />
              发送批注
            </button>
          </>
        ) : (
          <>
            <Check size={16} />
            <span>批注已发送</span>
          </>
        )}
        {recent && (
          <a
            target="_blank"
            rel="noopener noreferrer"
            href={"/?threadId=" + encodeURIComponent(recent.threadId)}
          >
            查看会话 <ExternalLink size={14} />
          </a>
        )}
      </div>
      {open && places.length > 0 && (
        <Review
          {...props}
          places={places}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Review({
  places,
  board,
  project,
  ready,
  acknowledge,
  close,
}: DispatchProps & { places: Place[]; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState(
    () => new Set(places.filter((p) => !p.missing).map((p) => p.key))
  );
  const [threads, setThreads] = useState<ProjectHomeThread[]>();
  const [target, setTarget] = useState<string>();
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const selected = places.filter((p) => !p.missing && checked.has(p.key));
  const ids = selected.flatMap((p) => p.pending.map((el) => el.id));
  const previous = selected[0]?.previous?.threadId;
  const suggested =
    previous &&
    selected.every((p) => p.previous?.threadId === previous) &&
    threads?.some((t) => t.id === previous)
      ? previous
      : "";
  const destination = target ?? suggested;
  const chosen = threads?.find((t) => t.id === destination);
  const unavailable = Boolean(
    destination &&
      (!chosen || chosen.status === "busy" || chosen.needs_user_input)
  );

  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const controller = new AbortController();
    fetchBoard("/be/api/projects/" + encodeURIComponent(project) + "/home", {
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data) => setThreads(data.threads ?? []))
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadError("已有会话加载失败，可重新打开或新建会话。");
          setThreads([]);
        }
      });
    return () => {
      controller.abort();
      el.close();
    };
  }, [project]);

  async function send() {
    if (!ready || !ids.length || busy || unavailable || !threads) return;
    setBusy(true);
    setError("");
    try {
      const response = await codexFetch(
        "/be/api/codex/whiteboard/dispatch",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project,
            revision: board.revision,
            commentIds: ids,
            threadId: destination || null,
            instruction: instruction.trim(),
          }),
        },
        ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.turnId || !result.threadId)
        throw new Error(result?.error || "没有收到发送确认，请先检查会话。");
      acknowledge(ids, result);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "发送失败，请重试。");
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      aria-label="发送白板批注"
      className={styles.composer + " " + styles.review}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className={styles.heading}>
        <strong>发送白板批注</strong>
        <button
          aria-label="关闭"
          disabled={busy}
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      <div className={styles.batchList}>
        {places.map((p, i) => (
          <label key={p.key}>
            <input
              type="checkbox"
              disabled={busy || p.missing}
              checked={!p.missing && checked.has(p.key)}
              onChange={() =>
                setChecked((prev) => {
                  const next = new Set(prev);
                  if (next.has(p.key)) next.delete(p.key);
                  else next.add(p.key);
                  return next;
                })
              }
            />
            <div>
              <small>
                {i + 1} · {p.missing ? "选区已删除" : p.name}
              </small>
              {p.pending.map((el) => (
                <p key={el.id}>
                  {el.type === "text" ? el.text : ""}
                  {el.customData?.jw?.name &&
                  el.type === "text" &&
                  el.text !== el.customData.jw.name
                    ? " · " + el.customData.jw.name
                    : ""}
                </p>
              ))}
            </div>
          </label>
        ))}
      </div>
      <label className={styles.destination}>
        发送到
        <select
          aria-label="发送到"
          disabled={!threads || busy}
          value={destination}
          onChange={(e) => {
            setTarget(e.target.value);
            setError("");
          }}
        >
          <option value="">
            {!threads ? "正在加载课题会话…" : "金乌 · 新建课题会话"}
          </option>
          {threads?.length === 0 && !loadError && (
            <option disabled>暂无可继续的课题会话</option>
          )}
          {threads?.map((t) => (
            <option
              key={t.id}
              value={t.id}
              disabled={t.status === "busy" || t.needs_user_input}
            >
              {t.title}
              {t.status === "busy" || t.needs_user_input ? "（忙碌）" : ""}
            </option>
          ))}
        </select>
      </label>
      <textarea
        aria-label="补充要求"
        rows={2}
        maxLength={2000}
        value={instruction}
        disabled={busy}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder="补充这批批注的处理要求（可选）"
      />
      {(error || loadError || unavailable) && (
        <p
          role="alert"
          className={styles.error}
        >
          {error || loadError || "原会话正在处理任务，请稍后再试或切换会话。"}
        </p>
      )}
      <footer>
        <small>
          {ready
            ? `已选 ${selected.length} 处 · ${ids.length} 条批注`
            : "等待白板同步…"}
        </small>
        <button
          className={styles.primary}
          disabled={!ready || !threads || !ids.length || busy || unavailable}
          onClick={() => void send()}
        >
          {busy ? "发送中…" : destination ? "派发到会话" : "发送给金乌"}
        </button>
      </footer>
    </dialog>
  );
}
