import { createContext, useCallback, useEffect, useRef, type RefCallback } from "react";

export const BotBubbleRef = createContext<RefCallback<HTMLDivElement> | null>(null);

export function useBotBubbleMotion() {
  const ready = useRef(false);
  const sending = useRef<Animation | null>(null);
  useEffect(() => {
    // The runtime publishes the loaded history from its parent effect, after
    // the message list mounts. Skip that entire first frame, including refs.
    const frame = requestAnimationFrame(() => { ready.current = true; });
    return () => cancelAnimationFrame(frame);
  }, []);

  return useCallback((node: HTMLDivElement | null) => {
    if (!node || !ready.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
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
