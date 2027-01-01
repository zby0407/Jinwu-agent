import { createContext, useCallback, useRef, type RefCallback } from "react";
import { useChatContext } from "@/providers/ChatProvider";

export const BotBubbleRef = createContext<RefCallback<HTMLDivElement> | null>(null);

export function useBotBubbleMotion() {
  const { codexItems, codexActiveTurnId } = useChatContext();
  // ChatInterface mounts the keyed list after loading the snapshot. The
  // assistant runtime may publish those same items to the DOM much later.
  const seen = useRef<Set<string> | null>(null);
  if (!seen.current) {
    seen.current = new Set(codexItems.map(item => String(item.id)));
    for (const item of codexItems) {
      // An interrupted turn can still show its last progress bubble on reload.
      if (item.turnId) seen.current.add(`progress:${item.turnId}`);
      // One persisted spawn can represent several speaker bubbles.
      if (item.type === "collabAgentToolCall" && Array.isArray(item.receiverThreadIds)) {
        for (const child of item.receiverThreadIds) seen.current.add(`native-subagent-${child}`);
      }
    }
    if (codexActiveTurnId) seen.current.add(`progress:${codexActiveTurnId}`);
  }
  const sending = useRef<Animation | null>(null);

  return useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const id = node.dataset.bubbleId;
    if (id) {
      if (seen.current?.has(id)) return;
      seen.current?.add(id);
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const outgoing = node.classList.contains("chat-user-message");
    if (outgoing && !node.dataset.sending) {
      // A server echo can replace the optimistic node mid-flight with a new ID.
      const effect = sending.current?.effect;
      if (effect instanceof KeyframeEffect && effect.target?.textContent === node.textContent) {
        effect.target = node;
      }
      return;
    }
    if (node.getAnimations().length) return;
    const viewport = node.closest("[data-jw-chat-scroll-root]");
    const rise = outgoing && viewport
      ? Math.max(32, viewport.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom - 6)
      : 14;
    const animation = node.animate([
      { transform: `translateY(${rise}px) scale(${outgoing ? 0.82 : 0.7})`, opacity: outgoing ? 0.45 : 0, easing: "cubic-bezier(.23,.72,.31,1)" },
      { opacity: 1, offset: 0.26 },
      { transform: "translateY(-1px) scale(1.012)", offset: 0.72, easing: "ease-out" },
      { transform: "none", opacity: 1 },
    ], { duration: outgoing ? 360 : 285 });
    if (outgoing) {
      sending.current = animation;
      animation.onfinish = () => {
        if (sending.current === animation) sending.current = null;
      };
    }
  }, []);
}
