"use client";

import { useEffect, useRef, useState } from "react";
import {
  Excalidraw,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import {
  ArrowLeft,
  Maximize,
  MessageSquarePlus,
  MessageSquareText,
  Paperclip,
  PanelRight,
} from "@/components/kubai-icons";
import { usePlatformTheme } from "@/providers/ThemeProvider";
import { fetchBoard, type BoardData } from "@/lib/whiteboard";
import {
  fitBoard,
  restoreCanvas,
  syncBoard,
  type Comments,
  type Status,
} from "./sync";
import { Dispatch } from "./Dispatch";
import { CommentLayer } from "./CommentLayer";
import { authorship, insertNote, makeComment, type Draft } from "./annotations";
import { Composer, Contributors } from "./Collaborate";
import styles from "./board.module.css";

export default function Board({ projectId }: { projectId: string }) {
  const theme = usePlatformTheme();
  const url = `/be/api/projects/${encodeURIComponent(projectId)}/whiteboard`;
  const home = `/?view=project&projectId=${encodeURIComponent(projectId)}`;
  const [initial, setInitial] = useState<BoardData>();
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [status, setStatus] = useState<Status>({ text: "正在加载…" });
  const [selection, setSelection] = useState("");
  const [saved, setSaved] = useState<BoardData>();
  const [compose, setCompose] = useState<{
    mode: "note" | "file";
    targets: string[];
  }>();
  const [placing, setPlacing] = useState<Draft>();
  const [commenting, setCommenting] = useState(false);
  const [comments, setComments] = useState<Comments>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const sync = useRef<ReturnType<typeof syncBoard> | null>(null);
  const [sources, setSources] = useState(false);
  const ids = selection ? selection.split(",") : [];
  const board = saved ?? initial;
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetchBoard(url)
      .then((r) => r.json())
      .then((data: BoardData) => {
        if (!active) return;
        document.title = data.name + " · 白板 | 金乌";
        setInitial(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [url]);

  useEffect(() => {
    if (!api || !initial) return;
    const controller = syncBoard(
      api,
      url,
      initial,
      setStatus,
      setSelection,
      setSaved,
      setComments
    );
    sync.current = controller;
    return () => {
      controller.stop();
      sync.current = null;
    };
  }, [api, initial, url]);

  useEffect(() => {
    if ((!placing && !sources && !commenting) || targets.length) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setCommenting(false);
        setPlacing(undefined);
        setSources(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [placing, sources, commenting, targets.length]);

  function toggleCommenting() {
    setSources(false);
    setPlacing(undefined);
    setTargets(commenting ? [] : ids);
    setCommenting(!commenting);
  }

  function start(mode: "note" | "file") {
    setCommenting(false);
    setSources(false);
    setPlacing(undefined);
    setCompose({ mode, targets: ids });
  }

  return (
    <main className={styles.board}>
      <header className={styles.header}>
        <a
          href={home}
          className={styles.home}
          title="回到课题主页"
        >
          <ArrowLeft size={17} />
          <span>{initial?.name ?? "课题"}</span>
        </a>
        <span className={styles.divider}>/</span>
        <h1>白板</h1>
        {ids.length > 0 && board && (
          <button
            className={styles.origin}
            onClick={() => setSources(true)}
          >
            {authorship(board, ids)}
          </button>
        )}
        <span
          className={styles.status}
          role="status"
        >
          {status.revision !== undefined && <i />} {status.text}
        </span>
        <button
          title="缩放至全部内容"
          aria-label="缩放至全部内容"
          onClick={() => api && fitBoard(api, true)}
        >
          <Maximize
            size={17}
            variant="outline"
          />
        </button>
        <button
          aria-label="白板来源"
          aria-pressed={sources}
          title="按创建者查看白板内容"
          disabled={!api}
          onClick={() => {
            setPlacing(undefined);
            setCommenting(false);
            setSources(!sources);
          }}
        >
          <PanelRight
            size={17}
            variant="outline"
          />
          <span className={styles.caption}>来源</span>
        </button>
        <a
          className={styles.chat}
          aria-label={selection ? "问金乌选区" : "问金乌"}
          target="_blank"
          rel="noopener"
          aria-disabled={status.revision === undefined}
          href={
            status.revision === undefined
              ? undefined
              : `${home}&board=${encodeURIComponent(selection || "all")}`
          }
          title={selection ? "问金乌选区" : "在课题会话里问金乌"}
        >
          <MessageSquarePlus
            size={16}
            variant="outline"
          />
        </a>
        <button
          disabled={!api}
          onClick={() => start("file")}
          title="附上文件或课题会话"
          aria-label="附上文件或会话"
        >
          <Paperclip
            size={17}
            variant="outline"
          />
          <span className={styles.caption}>附上</span>
        </button>
        <button
          disabled={!api}
          onClick={toggleCommenting}
          aria-pressed={commenting}
          className={styles.primary}
          title={
            commenting ? "退出批注，继续绘图" : "批注模式 · 点击或框选元素"
          }
        >
          <MessageSquareText
            size={16}
            variant="outline"
          />
          {commenting ? "完成批注" : "批注"}
        </button>
      </header>
      {compose && api && (
        <Composer
          project={projectId}
          targets={compose.targets}
          initialMode={compose.mode}
          close={() => setCompose(undefined)}
          add={(draft) => {
            if (
              draft.targetIds.length &&
              api
                .getSceneElements()
                .some((el) => draft.targetIds.includes(el.id))
            ) {
              insertNote(api, projectId, draft);
            } else setPlacing({ ...draft, targetIds: [] });
            setCompose(undefined);
          }}
        />
      )}
      {error && (
        <div
          className={styles.warning}
          role="alert"
        >
          {error}
          <button onClick={() => location.reload()}>重新加载</button>
        </div>
      )}
      {status.error && (
        <div
          className={styles.warning}
          role="alert"
        >
          {status.error}
          {status.retry && <button onClick={status.retry}>重试</button>}
          {status.resolve && (
            <>
              <button onClick={() => status.resolve?.("local")}>
                冲突处保留我的修改
              </button>
              <button onClick={() => status.resolve?.("remote")}>
                冲突处采用共享版
              </button>
            </>
          )}
        </div>
      )}
      <div
        className={styles.canvas}
        data-commenting={commenting}
      >
        {api && board && (
          <CommentLayer
            api={api}
            project={projectId}
            board={board}
            active={commenting}
            targets={targets}
            select={setTargets}
            comments={comments}
            post={(draft) => {
              const el = makeComment(api, projectId, draft);
              sync.current?.changeComments((prev) => [...prev, el]);
              setTargets([]);
            }}
            remove={(id) =>
              sync.current?.changeComments((prev) =>
                prev.filter((el) => el.id !== id)
              )
            }
          />
        )}
        {api && board && (
          <Dispatch
            project={projectId}
            board={board}
            ready={status.revision === board.revision && !status.error}
            acknowledge={(ids, receipt) =>
              sync.current?.acknowledge(ids, receipt)
            }
          />
        )}
        {api && board && sources && (
          <Contributors
            data={board}
            openComments={setTargets}
            api={api}
            close={() => setSources(false)}
          />
        )}
        {placing && api && (
          <div
            className={styles.placing}
            onClick={(event) => {
              insertNote(
                api,
                projectId,
                placing,
                viewportCoordsToSceneCoords(event, api.getAppState())
              );
              setPlacing(undefined);
            }}
          >
            <span>
              点击画布放置{placing.reference ? "引用" : "批注"}
              <button
                onClick={(event) => {
                  event.stopPropagation();
                  setPlacing(undefined);
                }}
              >
                取消
              </button>
            </span>
          </div>
        )}
        {initial && (
          <Excalidraw
            name={initial.name + " · 白板"}
            langCode="zh-CN"
            theme={theme}
            excalidrawAPI={setApi}
            initialData={() => ({
              elements: restoreCanvas(initial),
              files: initial.files,
              appState: initial.appState,
              scrollToContent: true,
            })}
            viewModeEnabled={commenting}
            autoFocus
            aiEnabled={false}
            validateEmbeddable={false}
          />
        )}
      </div>
    </main>
  );
}
