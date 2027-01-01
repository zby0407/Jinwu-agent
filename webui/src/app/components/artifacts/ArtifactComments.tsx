"use client";

import { ChevronDown, ChevronUp, MessageSquareText, Send, X } from "@/components/kubai-icons";
import { toast } from "sonner";
import type { FeedbackSubmitResult } from "@/lib/chatFeedback";
import type { ChatArtifact, Reference } from "@/lib/chatArtifacts";
import { commentMessage } from "./artifactReview";
import type { useArtifactComments } from "./useArtifactComments";

export type SendComments = (message: string) => FeedbackSubmitResult;

export function ArtifactComments({ comments, doc, item, onSend }: {
  comments: ReturnType<typeof useArtifactComments>;
  doc: ChatArtifact;
  item: Reference;
  onSend: SendComments;
}) {
  const { notes, draft, expanded, setExpanded, edit, remove } = comments;
  const Chevron = expanded ? ChevronDown : ChevronUp;

  function send() {
    if (draft || !notes.length) return;
    const result = onSend(commentMessage(doc, item, notes));
    if (!result.accepted) {
      toast.error("当前会话暂时无法发送，批注已保留。");
      return;
    }
    comments.clear();
    toast.success(result.queued ? "评论已加入当前会话的发送队列" : "评论已提交到当前会话");
  }

  return <div className="art-comments" role="group" aria-label="待发送的批注">
    {expanded && <div className="art-note-list">
      {notes.map((note, i) => (
        <div className="art-note art-note-head" key={i}>
          <button type="button" className="art-note-edit" aria-label={"编辑批注 " + (i + 1)}
            title={note.quote + "\n" + note.text} onClick={() => { setExpanded(false); edit(note); }}>
            <span className="art-note-quote">{i + 1}. {note.quote}</span>
            <span className="art-note-summary">{note.text}</span>
          </button>
          <button type="button" className="art-icon" aria-label={"删除批注 " + (i + 1)} title="删除批注" onClick={() => remove(note)}>
            <X variant="outline" size={15} />
          </button>
        </div>
      ))}
    </div>}
    <div className="art-comment-send">
      <button type="button" disabled={!!draft} className="art-review" aria-expanded={expanded} title="查看、编辑或删除批注"
        onClick={() => setExpanded(!expanded)}>
        <MessageSquareText variant="outline" size={15} />{notes.length} 处待发送<Chevron variant="outline" size={13} />
      </button>
      {!expanded && !draft && <small className="art-hint">可继续选文</small>}
      {!draft && <button type="button" className="art-btn primary" title="将所有批注一起发给当前会话的 Agent"
        onClick={event => { if (event.detail <= 1) send(); }}>
        <Send variant="outline" size={15} />发送评论
      </button>}
    </div>
  </div>;
}
