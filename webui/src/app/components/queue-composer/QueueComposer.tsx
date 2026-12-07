"use client";

/**
 * QueueComposer — an AI chat input bar with a prompt queue, modelled after
 * the "AI chat bar that queues prompts" reference clip:
 *
 * - dark rounded input ('Plan, Build, Automate / @ for context') with a Build
 *   dropdown, a model picker, a mic and a send button; an 'Upgrade to Pro'
 *   banner sits below.
 * - typing a slash command (e.g. `slack`) opens a command menu; picking a
 *   command turns the typed text into chips inside the input
 *   ('Create channel' + 'design-team').
 * - messages sent while the agent is busy stack into a 'Queued' card that
 *   grows above the input with a live counter (1/3); rows can be edited or
 *   removed and the card header collapses the list.
 * - as the agent finishes one, it slides out of the queue and the counter
 *   updates.
 *
 * Motion: only transform and opacity animate. All movement is interruptible
 * (springs / tween retargeting) and replaced by fades when the user prefers
 * reduced motion.
 */

import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
} from "framer-motion";
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Mic,
  Pencil,
  Plus,
  Sparkles,
  Trash as Trash2,
  X,
} from "@/components/kubai-icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* ---------------------------------- types --------------------------------- */

export interface QueueItem {
  id: number;
  text: string;
}

export interface SlashCommand {
  id: string;
  app: string;
  label: string;
}

export interface QueueComposerProps {
  /** Whether the agent is currently working: sends become queued and the
   * send button becomes a stop button. */
  agentBusy: boolean;
  /** Current queued items, oldest first. */
  queue: QueueItem[];
  /** Total ever queued + completed in the current batch, for the 1/3 counter. */
  queueTotal: number;
  /** Position of the head item in the batch (what the counter shows). */
  queueCursor: number;
  onSend: (text: string) => void;
  onStop?: () => void;
  onRemoveQueued?: (id: number) => void;
  onEditQueued?: (id: number) => void;
  commands?: SlashCommand[];
  className?: string;
}

/* ------------------------------- motion setup ------------------------------ */

const SPRING: Transition = { type: "spring", stiffness: 520, damping: 38, mass: 0.9 };
const TWEEN: Transition = { duration: 0.22, ease: [0.2, 0, 0, 1] };

function useMotionVariants() {
  const reduced = useReducedMotion() ?? false;
  return useMemo(() => {
    const queueItem = reduced
      ? {
          initial: { opacity: 0 },
          animate: { opacity: 1 },
          exit: { opacity: 0, transition: { duration: 0.12 } },
        }
      : {
          initial: { opacity: 0, y: 10, scale: 0.98 },
          animate: { opacity: 1, y: 0, scale: 1 },
          exit: { opacity: 0, x: -24, scale: 0.96, transition: TWEEN },
        };
    const card = reduced
      ? {
          initial: { opacity: 0 },
          animate: { opacity: 1 },
          exit: { opacity: 0, transition: { duration: 0.12 } },
        }
      : {
          initial: { opacity: 0, y: 14, scale: 0.97 },
          animate: { opacity: 1, y: 0, scale: 1 },
          exit: { opacity: 0, y: 8, scale: 0.98, transition: TWEEN },
        };
    const chip = reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
      : {
          initial: { opacity: 0, scale: 0.85 },
          animate: { opacity: 1, scale: 1 },
          exit: { opacity: 0, scale: 0.85 },
        };
    const overlay = reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
      : {
          initial: { opacity: 0, y: -6, scale: 0.98 },
          animate: { opacity: 1, y: 0, scale: 1 },
          exit: { opacity: 0, y: -4, scale: 0.98 },
        };
    const pop = reduced ? { duration: 0.12 } : SPRING;
    return { queueItem, card, chip, overlay, pop, reduced };
  }, [reduced]);
}

/* --------------------------------- pieces --------------------------------- */

function CounterDigits({ value }: { value: number }) {
  const v = useMotionVariants();
  return (
    <span className="relative inline-flex h-4 w-[1ch] justify-center overflow-hidden align-middle leading-4">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={value}
          initial={v.reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={v.reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
          transition={{ duration: 0.1, ease: "easeOut" }}
          className="tabular-nums"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

interface PillButtonProps {
  label: string;
  icon?: React.ReactNode;
  onClick?: () => void;
  menu?: boolean;
  title?: string;
}

function PillButton({ label, icon, onClick, menu = true, title }: PillButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2.5 text-xs font-medium text-neutral-300 transition-colors hover:bg-white/[0.12] hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    >
      {icon}
      <span className="whitespace-nowrap">{label}</span>
      {menu && <ChevronDown className="size-3 opacity-60" aria-hidden="true" />}
    </button>
  );
}

function Chip({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  const v = useMotionVariants();
  return (
    <motion.span
      layout
      variants={v.chip}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={v.pop}
      className="inline-flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.09] pl-1.5 pr-1 text-xs font-medium text-neutral-100"
    >
      <span className="max-w-40 truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`移除 ${label}`}
        className="rounded text-neutral-400 transition-colors hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </motion.span>
  );
}

/* -------------------------------- component -------------------------------- */

export function QueueComposer({
  agentBusy,
  queue,
  queueTotal,
  queueCursor,
  onSend,
  onStop,
  onRemoveQueued,
  onEditQueued,
  commands = DEFAULT_COMMANDS,
  className,
}: QueueComposerProps) {
  const v = useMotionVariants();
  const [text, setText] = useState("");
  const [chips, setChips] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuIndex, setMenuIndex] = useState(0);
  const [buildOpen, setBuildOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [model, setModel] = useState("GPT-5.6 Sol Medium");
  const [bannerVisible, setBannerVisible] = useState(true);
  const [queueExpanded, setQueueExpanded] = useState(true);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const trimmed = text.trim();
  const menuFilter = trimmed.toLowerCase().replace(/^\//, "");
  const matchedCommands = useMemo(() => {
    if (!menuFilter) return [];
    return commands.filter(
      (c) =>
        c.app.toLowerCase().includes(menuFilter) ||
        c.label.toLowerCase().includes(menuFilter)
    );
  }, [commands, menuFilter]);

  useEffect(() => {
    setMenuOpen(matchedCommands.length > 0 && chips.length === 0 && trimmed.length > 0);
    setMenuIndex(0);
  }, [matchedCommands.length, chips.length, trimmed]);

  // close popovers on outside click
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setBuildOpen(false);
        setModelOpen(false);
      }
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);

  const pickCommand = useCallback(
    (cmd: SlashCommand) => {
      // typed text before the space after the matched command word becomes the
      // command chip; the rest becomes the argument chip or stays as input
      setChips((prev) => [...prev, cmd.label]);
      setText("");
      setMenuOpen(false);
      inputRef.current?.focus();
    },
    []
  );

  const commitArgumentChip = useCallback(() => {
    if (!trimmed) return false;
    setChips((prev) => [...prev, trimmed]);
    setText("");
    return true;
  }, [trimmed]);

  const send = useCallback(() => {
    const parts = [...chips];
    if (trimmed) parts.push(trimmed);
    if (parts.length === 0) return;
    onSend(parts.join(" "));
    setChips([]);
    setText("");
  }, [chips, trimmed, onSend]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (menuOpen && matchedCommands.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMenuIndex((i) => (i + 1) % matchedCommands.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMenuIndex((i) => (i - 1 + matchedCommands.length) % matchedCommands.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pickCommand(matchedCommands[Math.min(menuIndex, matchedCommands.length - 1)]);
        return;
      }
    }
    if (event.key === "Enter") {
      event.preventDefault();
      send();
      return;
    }
    if (event.key === " " && chips.length > 0 && trimmed.length > 0) {
      // once a command chip exists, a space after the argument commits it as a chip
      event.preventDefault();
      commitArgumentChip();
      return;
    }
    if (event.key === "Backspace" && text.length === 0 && chips.length > 0) {
      event.preventDefault();
      setChips((prev) => prev.slice(0, -1));
    }
  };

  const placeholder = agentBusy
    ? "Add a follow-up"
    : "Plan, Build, Automate / @ for context";

  const canSend = trimmed.length > 0 || chips.length > 0;

  return (
    <div ref={rootRef} className={className} data-testid="queue-composer">
      {/* queued card — the input overlaps its bottom edge */}
      <div className="relative">
        <AnimatePresence initial={false}>
          {queue.length > 0 && (
            <motion.div
              key="queue-card"
              layout="position"
              variants={v.card}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={v.pop}
              className="relative mx-1 rounded-t-2xl rounded-b-lg border border-white/10 bg-[#232327] px-3 pb-6 pt-1.5 shadow-2xl shadow-black/40"
              data-testid="queue-card"
            >
              <button
                type="button"
                onClick={() => setQueueExpanded((open) => !open)}
                aria-expanded={queueExpanded}
                className="flex w-full items-center justify-between py-1 text-xs text-neutral-400 transition-colors hover:text-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  {queueExpanded ? (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  )}
                  Queued
                </span>
                <span className="tabular-nums text-neutral-500" data-testid="queue-counter">
                  <CounterDigits value={queueCursor} />
                  <span className="text-neutral-600">/{queueTotal}</span>
                </span>
              </button>
              <AnimatePresence initial={false}>
                {queueExpanded &&
                  queue.map((item) => (
                    <motion.div
                      key={item.id}
                      layout="position"
                      variants={v.queueItem}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={v.pop}
                      className="group flex items-center gap-2 py-1.5"
                      data-testid="queue-item"
                    >
                      <LoaderCircle
                        className="size-3.5 shrink-0 text-neutral-500"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-neutral-200">
                        {item.text}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                        {onEditQueued && (
                          <button
                            type="button"
                            onClick={() => onEditQueued(item.id)}
                            aria-label={`编辑「${item.text}」`}
                            className="inline-flex h-6 items-center gap-1 rounded-md bg-white/[0.08] px-1.5 text-xs text-neutral-300 transition-colors hover:bg-white/[0.15] hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500"
                          >
                            <Pencil className="size-3" aria-hidden="true" />
                          </button>
                        )}
                        {onRemoveQueued && (
                          <button
                            type="button"
                            onClick={() => onRemoveQueued(item.id)}
                            aria-label={`删除「${item.text}」`}
                            className="inline-flex h-6 items-center gap-1 rounded-md bg-white/[0.08] px-1.5 text-xs text-neutral-300 transition-colors hover:bg-white/[0.15] hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500"
                          >
                            <Trash2 className="size-3" aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    </motion.div>
                  ))}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>

        {/* input bar — overlaps the queue card's bottom padding */}
        <div
          className={`relative z-10 rounded-2xl border border-sky-500/50 bg-[#17171b] shadow-xl shadow-black/40 ${
            queue.length > 0 ? "-mt-5" : ""
          }`}
        >
          {/* command menu */}
          <AnimatePresence>
            {menuOpen && (
              <motion.div
                key="command-menu"
                variants={v.overlay}
                initial="initial"
                animate="animate"
                exit="exit"
                transition={v.reduced ? { duration: 0.12 } : TWEEN}
                className="absolute bottom-full left-2 z-20 mb-2 w-56 overflow-hidden rounded-xl border border-white/10 bg-[#232327] py-1 shadow-2xl shadow-black/50"
                role="listbox"
                aria-label="命令"
              >
                {matchedCommands.map((cmd, index) => (
                  <button
                    key={cmd.id}
                    type="button"
                    role="option"
                    aria-selected={index === menuIndex}
                    onMouseEnter={() => setMenuIndex(index)}
                    onClick={() => pickCommand(cmd)}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors ${
                      index === menuIndex
                        ? "bg-white/[0.08] text-neutral-100"
                        : "text-neutral-300"
                    }`}
                  >
                    <span className="text-xs text-neutral-500">{cmd.app}</span>
                    <span className="truncate">{cmd.label}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* text row */}
          <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-3 pt-2">
            <AnimatePresence initial={false} mode="popLayout">
              {chips.map((chip, index) => (
                <Chip
                  key={`${chip}-${index}`}
                  label={chip}
                  onRemove={() =>
                    setChips((prev) => prev.filter((_, i) => i !== index))
                  }
                />
              ))}
            </AnimatePresence>
            <input
              ref={inputRef}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={chips.length === 0 ? placeholder : ""}
              aria-label="消息"
              className="min-w-24 flex-1 bg-transparent pb-0.5 text-sm text-neutral-100 outline-none placeholder:text-neutral-500"
            />
          </div>

          {/* controls row */}
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="添加"
                title="添加"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-neutral-300 transition-colors hover:bg-white/[0.12] hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
              <div className="relative">
                <PillButton
                  label="Build"
                  onClick={() => {
                    setBuildOpen((open) => !open);
                    setModelOpen(false);
                  }}
                />
                <AnimatePresence>
                  {buildOpen && (
                    <motion.div
                      key="build-menu"
                      variants={v.overlay}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={v.reduced ? { duration: 0.12 } : TWEEN}
                      className="absolute bottom-full left-0 z-20 mb-2 w-40 overflow-hidden rounded-xl border border-white/10 bg-[#232327] py-1 shadow-2xl shadow-black/50"
                      role="menu"
                    >
                      {["Plan", "Build", "Automate"].map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="menuitem"
                          onClick={() => setBuildOpen(false)}
                          className="flex w-full items-center px-3 py-1.5 text-left text-sm text-neutral-300 transition-colors hover:bg-white/[0.08] hover:text-neutral-100"
                        >
                          {mode}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <div className="relative">
                <PillButton
                  label={model}
                  icon={<Sparkles className="size-3 text-neutral-400" aria-hidden="true" />}
                  onClick={() => {
                    setModelOpen((open) => !open);
                    setBuildOpen(false);
                  }}
                  title="选择模型"
                />
                <AnimatePresence>
                  {modelOpen && (
                    <motion.div
                      key="model-menu"
                      variants={v.overlay}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={v.reduced ? { duration: 0.12 } : TWEEN}
                      className="absolute bottom-full left-0 z-20 mb-2 w-52 overflow-hidden rounded-xl border border-white/10 bg-[#232327] py-1 shadow-2xl shadow-black/50"
                      role="menu"
                    >
                      {["GPT-5.6 Sol Medium", "GPT-5.6 Sol High", "Claude Sonnet 4.6"].map(
                        (name) => (
                          <button
                            key={name}
                            type="button"
                            role="menuitemradio"
                            aria-checked={model === name}
                            onClick={() => {
                              setModel(name);
                              setModelOpen(false);
                            }}
                            className={`flex w-full items-center px-3 py-1.5 text-left text-sm transition-colors hover:bg-white/[0.08] ${
                              model === name ? "text-neutral-100" : "text-neutral-300"
                            }`}
                          >
                            {name}
                          </button>
                        )
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="语音输入"
                title="语音输入"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/[0.08] hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <Mic className="size-4" aria-hidden="true" />
              </button>
              {agentBusy ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="停止生成"
                  title="停止生成"
                  data-testid="stop-button"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-neutral-900 shadow-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 active:scale-95"
                >
                  <span className="size-2.5 rounded-[3px] bg-neutral-900" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={send}
                  disabled={!canSend}
                  aria-label="发送消息"
                  title="发送消息"
                  data-testid="send-button"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-sky-500 text-white shadow-sm transition-all hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 active:scale-95 disabled:opacity-40 disabled:hover:bg-sky-500"
                >
                  <ArrowUp className="size-4" strokeWidth={2.5} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* upgrade banner */}
      <AnimatePresence initial={false}>
        {bannerVisible && (
          <motion.div
            key="upgrade-banner"
            variants={v.card}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={v.pop}
            className="mx-1 mt-2 flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-gradient-to-r from-[#1a1f1b] via-[#1d2a20] to-[#14211a] py-1.5 pl-3 pr-2 shadow-lg shadow-black/30"
            data-testid="upgrade-banner"
          >
            <span className="text-xs text-neutral-300">
              Upgrade to Pro.{" "}
              <span className="text-neutral-400">See Pro benefits</span>
            </span>
            <span className="flex items-center gap-1">
              <button
                type="button"
                className="inline-flex h-6 items-center rounded-full border border-emerald-300/30 bg-emerald-400/20 px-2.5 text-xs font-medium text-emerald-100 transition-colors hover:bg-emerald-400/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                Upgrade
              </button>
              <button
                type="button"
                onClick={() => setBannerVisible(false)}
                aria-label="关闭升级提示"
                className="inline-flex size-6 items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-white/[0.08] hover:text-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export const DEFAULT_COMMANDS: SlashCommand[] = [
  { id: "create-channel", app: "Slack", label: "Create channel" },
  { id: "invite-users", app: "Slack", label: "Invite users to channel" },
  { id: "channel-info", app: "Slack", label: "Get channel info" },
  { id: "message-blocks", app: "Slack", label: "Send message blocks" },
  { id: "text-message", app: "Slack", label: "Send text message" },
];
