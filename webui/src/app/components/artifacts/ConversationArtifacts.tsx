"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { toast } from "sonner";
import { MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import {
  collectArtifacts, refLabel, type ChatArtifact, type Reference, type Revision,
} from "@/lib/chatArtifacts";
import { inlineReferenceClass } from "../tasks/TaskLink";
import { MetricPreview } from "./MetricPreview";
import ArtifactReader from "./ArtifactReader";
import { parseReview, type ReviewNote } from "./artifactReview";
import type { SendComments } from "./ArtifactComments";

type Preferences = {
  edits: Record<string, Revision[]>;
  adopted: Record<string, number>;
};

function readPreferences(key: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value?.edits && value.adopted) return value;
  } catch { /* Private browsing can restrict storage. */ }
  return { edits: {}, adopted: {} };
}

function withEdits(doc: ChatArtifact, prefs: Preferences) {
  const edits = prefs.edits[doc.key];
  if (doc.kind !== "plan" || !Array.isArray(edits)) return doc;
  // Local drafts carry only text. Never treat persisted values as file URLs.
  const versions: Revision[] = edits.flatMap(edit => typeof edit?.title === "string" && typeof edit?.body === "string"
    ? [{ title: edit.title, body: edit.body, author: "你", files: doc.versions[0].files }] : []);
  return { ...doc, versions: [...doc.versions, ...versions] };
}

type Catalog = {
  anchors: Map<string, Reference[]>;
  docs: Map<string, ChatArtifact>;
  prefs: Preferences;
  reviews: Map<string, ReviewNote[]>;
  open: (ref: Reference, noteId?: string) => void;
};
const Context = createContext<Catalog | null>(null);

type Props = {
  history: ThreadMessageLike[];
  queue: readonly { id: number; text: string; threadId: string | null }[];
  threadId?: string | null;
  onCompose: (text: string) => void;
  onSendComments: SendComments;
  children: ReactNode;
};

export function ConversationArtifacts({ history, queue, threadId, children, onCompose, onSendComments }: Props) {
  const sidebar = useContext(MarkdownSidebar);
  // Readers stay open across turns. Resolve the live send/queue handler only
  // when the user submits, and disconnect it when this conversation unmounts.
  const sender = useRef<SendComments | null>(null);
  useLayoutEffect(() => {
    sender.current = onSendComments;
    return () => { sender.current = null; };
  }, [onSendComments]);
  const storageKey = "jw.chatArtifacts.v1:" + threadId;
  // All open readers share the current edits and adoption state. Saving one
  // document must not overwrite changes made in another tab.
  const store = useMemo(() => {
    let current = readPreferences(storageKey);
    let reviews: ReviewNote[] = [];
    const listeners = new Set<() => void>();
    return {
      get: () => current,
      getReviews: () => reviews,
      updateReviews(next: ReviewNote[]) {
        // Streaming unrelated tokens should not replace live highlight ranges.
        if (reviews.length === next.length && reviews.every((note, i) => {
          const n = next[i];
          return note.id === n.id && note.docKey === n.docKey && note.ref.version === n.ref.version && note.number === n.number &&
            note.status === n.status && note.text === n.text && note.quote === n.quote && note.offset === n.offset;
        })) return;
        reviews = next;
        listeners.forEach(listener => listener());
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      persist(next: Preferences) {
        current = next;
        listeners.forEach(listener => listener());
        if (!threadId) return;
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          toast.warning("本机存储不可用，修改仅在本次打开会话期间保留。");
        }
      },
    };
  }, [storageKey, threadId]);
  const prefs = useSyncExternalStore(store.subscribe, store.get, store.get);
  const { docs: originals, anchors } = useMemo(() => collectArtifacts(history, threadId), [history, threadId]);
  const docs = useMemo(() => new Map(originals.map(doc => [doc.id, doc])), [originals]);

  // The transcript is the durable record. Queue entries and optimistic turns
  // keep the marks visible until the server echoes the confirmed user message.
  const reviews = useMemo(() => {
    const catalog = new Map(originals.map(doc => [doc.id, withEdits(doc, prefs)]));
    const entries = new Map<string, ReviewNote[]>();
    // Number links across batches within the same revision. Their navigation
    // identities remain tied to the originating message and its local index.
    const counts = new Map<string, number>();
    function add(text: string, id: string, status: ReviewNote["status"]) {
      const batch = parseReview(text, id, catalog, status);
      if (!batch) return;
      const key = refLabel(batch[0].ref);
      const count = counts.get(key) ?? 0;
      counts.set(key, count + batch.length);
      entries.set(id, batch.map(note => ({ ...note, number: count + note.number })));
    }
    for (const message of history) {
      if (message.role !== "user" || !message.id) continue;
      const content = message.content;
      const text = typeof content === "string" ? content :
        content.length === 1 && content[0].type === "text" ? content[0].text : "";
      const kind = message.metadata?.custom?.jwKind;
      add(text, message.id, kind === "sending" || kind === "failed" ? kind : "sent");
    }
    for (const pending of queue) {
      if (pending.threadId !== threadId) continue;
      add(pending.text, "queue:" + pending.id, "queued");
    }
    return entries;
  }, [history, originals, prefs, queue, threadId]);
  useLayoutEffect(() => store.updateReviews(Array.from(reviews.values()).flat()), [store, reviews]);

  function open(ref: Reference, noteId?: string) {
    const doc = docs.get(ref.id);
    if (!doc) return;
    const key = "artifact:" + doc.key + (doc.kind === "result" ? ":" + ref.version : "");
    const reveal = sidebar?.items.find(tab => tab.key === key)?.slots?.reveal.current;
    if (noteId && reveal) {
      sidebar?.select(key);
      reveal({ ...ref, noteId });
      return;
    }
    sidebar?.open(close => (
      <ArtifactPreview initial={ref} initialNoteId={noteId} docs={docs} store={store} onCompose={onCompose}
        onSendComments={message => sender.current?.(message) ?? { accepted: false, reason: "blocked" }} onDismiss={close} />
    ), {
      key,
      title: (doc.kind === "plan" ? "方案 " : "结果 ") + doc.id,
      kind: "artifact",
    });
  }

  return <Context.Provider value={{ anchors, docs, prefs, reviews, open }}>{children}</Context.Provider>;
}

// The sidebar keeps the opened snapshot stable while new messages stream in.
function ArtifactPreview({ initial, initialNoteId, docs, store, onCompose, onSendComments, onDismiss }: {
  initial: Reference;
  initialNoteId?: string;
  docs: Catalog["docs"];
  store: {
    get: () => Preferences;
    getReviews: () => ReviewNote[];
    subscribe: (listener: () => void) => () => void;
    persist: (next: Preferences) => void;
  };
  onCompose: Props["onCompose"];
  onSendComments: SendComments;
  onDismiss: () => void;
}) {
  const [item, setItem] = useState(initial);
  const prefs = useSyncExternalStore(store.subscribe, store.get, store.get);
  const reviews = useSyncExternalStore(store.subscribe, store.getReviews, store.getReviews);
  const doc = withEdits(docs.get(item.id)!, prefs);
  const sent = useMemo(() => reviews.filter(note => note.docKey === doc.key && note.ref.version === item.version),
    [reviews, doc.key, item.version]);
  const revision = doc.versions[item.version - 1];

  function save(_id: string, edit: Revision) {
    const next = { ...prefs, edits: { ...prefs.edits, [doc.key]: [...(prefs.edits[doc.key] ?? []), edit] } };
    store.persist(next);
    setItem({ id: doc.id, version: doc.versions.length + 1 });
  }
  function adopt() {
    const label = [doc.code, refLabel(item), revision.title].filter(Boolean).join(" · ");
    const adopted = { ...prefs.adopted };
    for (const other of docs.values()) {
      if (doc.group && other.group === doc.group) delete adopted[other.key];
    }
    adopted[doc.key] = item.version;
    store.persist({ ...prefs, adopted });
    onCompose("我采纳方案「" + label + "」，请按以下方案继续。\n\n" + revision.body);
    onDismiss();
  }

  return <ArtifactReader sent={sent} initialNoteId={initialNoteId} item={item} doc={doc} onView={setItem} onSave={save}
    graphic={doc.kind === "result" && <MetricPreview revision={revision} />}
    selected={{ id: doc.id, version: prefs.adopted[doc.key] }}
    onAdopt={adopt} onSendComments={onSendComments} onDismiss={onDismiss} />;
}

export function ArtifactReviewBubble({ messageId, children }: { messageId: string; children: ReactNode }) {
  const catalog = useContext(Context);
  const notes = catalog?.reviews.get(messageId);
  if (!catalog || !notes) return children;
  const doc = withEdits(catalog.docs.get(notes[0].ref.id)!, catalog.prefs);
  const label = (doc.kind === "plan" ? "方案 " : "结果 ") + doc.id;
  return <div className="art-review-message space-y-2">
    {notes.map(note => (
      <div key={note.id}>
        <div className="chat-artifact-links text-sm">
          <a className={inlineReferenceClass} data-artifact-kind={doc.kind} data-artifact-comment={note.number}
            href={"#artifact-" + doc.id + "-v" + note.ref.version}
            title={doc.versions[note.ref.version - 1].title}
            onClick={event => {
              event.preventDefault();
              catalog.open(note.ref, note.id);
            }}>
            {label}{doc.versions.length > 1 && " · v" + note.ref.version} · 批注 {note.number}
          </a>
        </div>
        <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note.text}</div>
      </div>
    ))}
  </div>;
}

export function ArtifactLinks({ anchor }: { anchor: string }) {
  const catalog = useContext(Context);
  const refs = catalog?.anchors.get(anchor);
  if (!catalog || !refs?.length) return null;
  const { docs, prefs, open } = catalog;
  return (
    <span className="chat-artifact-links">
      {refs.map(ref => {
        const doc = withEdits(docs.get(ref.id)!, prefs);
        const plan = doc.kind === "plan";
        const version = plan ? doc.versions.length : ref.version;
        const label = (plan ? "方案 " : "结果 ") + doc.id + (doc.versions.length > 1 ? " · v" + version : "");
        const title = doc.versions[version - 1].title;
        const adopted = plan && prefs.adopted[doc.key];
        const status = adopted ? (adopted === version ? "已采纳" : "v" + adopted + " 已采纳") : "";
        const id = "artifact-" + doc.id + "-v" + version;
        return (
          <a key={doc.key} id={id} href={"#" + id} className={inlineReferenceClass}
            data-artifact-kind={doc.kind} title={title} aria-label={[label, title, status].filter(Boolean).join(" ")}
            onClick={event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              open({ id: doc.id, version });
            }}>
            {label}{status && " · " + status}
          </a>
        );
      })}
    </span>
  );
}
