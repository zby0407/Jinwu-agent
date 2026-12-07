"use client";

/**
 * QuestionCard — the agent clarifying-questions widget, modelled after the
 * "Agent question cards above the chat box" reference clip:
 *
 * - a 'Preparing questions…' pill (with a small dot spinner) expands upward
 *   into a white card; the question types in character by character, then the
 *   radio options fade in with a 30ms stagger; a thin vertical progress rail
 *   sits on the right edge.
 * - choosing an option fills the radio, tints the row blue and ripples a
 *   circle out from the cursor; the card then slides its content up to the
 *   next question, where the final Skip turns into a blue outlined Submit.
 * - submitting collapses the card back into a 'Submitting answers…' pill.
 *
 * Motion: layout springs (stiffness 360 / damping 32) plus transform/opacity
 * only; every animation retargets when interrupted, and reduced motion turns
 * movement into fades.
 */

import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
} from "framer-motion";
import { X } from "@/components/kubai-icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AskUserQuestion } from "@/app/components/AskUserInterrupt";

const OTHER = "__other__";
const CARD_SPRING: Transition = { type: "spring", stiffness: 360, damping: 32 };
// the reference types the question in a quick flicker — much faster than a
// conversational typewriter (≈34 chars land in ~250ms)
const TYPE_MS = 7;

interface Ripple {
  id: number;
  x: number;
  y: number;
}

export interface QuestionCardProps {
  questions: AskUserQuestion[];
  /** true while the agent is still preparing the questions (pill state). */
  preparing?: boolean;
  onSubmit: (answers: string[]) => void;
  onCancel: () => void;
  isLoading?: boolean;
  className?: string;
}

function DotSpinner() {
  const reduced = useReducedMotion() ?? false;
  return (
    <span className="relative inline-flex size-5 items-center justify-center" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const angle = (i / 6) * Math.PI * 2;
        return (
          <motion.span
            key={i}
            className="absolute size-1 rounded-full bg-neutral-400"
            style={{
              x: Math.cos(angle) * 5.5,
              y: Math.sin(angle) * 5.5,
            }}
            animate={reduced ? { opacity: 0.55 } : { opacity: [0.25, 1, 0.25] }}
            transition={
              reduced
                ? { duration: 0 }
                : { duration: 1.1, repeat: Infinity, delay: i * 0.12, ease: "easeInOut" }
            }
          />
        );
      })}
    </span>
  );
}

function Typewriter({ text, reduced }: { text: string; reduced: boolean }) {
  const [len, setLen] = useState(reduced ? text.length : 0);
  useEffect(() => {
    if (reduced) {
      setLen(text.length);
      return;
    }
    setLen(0);
    const timer = setInterval(() => {
      setLen((n) => {
        if (n >= text.length) {
          clearInterval(timer);
          return n;
        }
        return n + 1;
      });
    }, TYPE_MS);
    return () => clearInterval(timer);
  }, [text, reduced]);
  return (
    <span>
      {text.slice(0, len)}
      {!reduced && len < text.length && (
        <span className="ml-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-neutral-500" />
      )}
    </span>
  );
}

export function QuestionCard({
  questions,
  preparing = false,
  onSubmit,
  onCancel,
  isLoading,
  className,
}: QuestionCardProps) {
  const reduced = useReducedMotion() ?? false;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ""));
  const [picked, setPicked] = useState<(string | null)[]>(() => questions.map(() => null));
  const [submitting, setSubmitting] = useState(false);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const rippleIdRef = useRef(0);

  const total = questions.length;
  const q = questions[Math.min(step, total - 1)];
  const isLast = step === total - 1;
  const isChoice = q?.type === "multiple_choice";
  // Options fade in after the question has finished typing, then stagger 30ms.
  // Driven by state (not mount-delayed transitions, which framer skips when the
  // subtree mounts inside an already-animating parent).
  const [revealCount, setRevealCount] = useState(0);
  useEffect(() => {
    const count = (q?.choices?.length ?? 0) + 1; // choices + the free-text row
    setRevealCount(0);
    if (reduced) {
      setRevealCount(count);
      return;
    }
    const typeMs = 150 + (q?.question.length ?? 0) * TYPE_MS + 100;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 1; i <= count; i++) {
      timers.push(setTimeout(() => setRevealCount(i), typeMs + (i - 1) * 30));
    }
    return () => timers.forEach(clearTimeout);
  }, [step, q, reduced]);

  const setAnswer = useCallback(
    (i: number, value: string) =>
      setAnswers((prev) => prev.map((a, idx) => (idx === i ? value : a))),
    []
  );
  const setPick = useCallback(
    (i: number, value: string | null) =>
      setPicked((prev) => prev.map((p, idx) => (idx === i ? value : p))),
    []
  );

  const advance = useCallback(() => {
    setStep((s) => Math.min(s + 1, total - 1));
  }, [total]);

  const pickChoice = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, value: string) => {
      if (isLoading || submitting) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const ripple: Ripple = {
        id: ++rippleIdRef.current,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      setRipples((prev) => [...prev, ripple]);
      setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== ripple.id));
      }, 650);
      setPick(step, value);
      setAnswer(step, value);
      // brief beat so the fill + tint register before the slide
      setTimeout(() => {
        if (!isLast) advance();
      }, reduced ? 60 : 320);
    },
    [advance, isLast, isLoading, reduced, setAnswer, setPick, step, submitting]
  );

  const skip = useCallback(() => {
    if (!isLast) {
      advance();
      return;
    }
    // last question: Skip becomes Submit
    setSubmitting(true);
    onSubmit(answers);
  }, [advance, answers, isLast, onSubmit]);

  const canSubmit = useMemo(
    () =>
      questions.every((question, i) => {
        const optional = question.type === "text" && question.required === false;
        return optional || (answers[i] ?? "").trim() !== "";
      }),
    [answers, questions]
  );

  const pill = (label: string, key: string) => (
    <motion.div
      key={key}
      layout
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
      transition={CARD_SPRING}
      className="flex h-12 w-full items-center justify-between gap-3 rounded-full bg-background pl-5 pr-2.5 shadow-sm shadow-black/5"
    >
      <span className="truncate text-sm text-neutral-500 dark:text-neutral-400">{label}</span>
      <DotSpinner />
    </motion.div>
  );

  return (
    <motion.div layout transition={CARD_SPRING} className={className} data-testid="question-card-root">
      <AnimatePresence mode="wait" initial={false}>
        {preparing && !submitting ? (
          pill("正在准备问题…", "preparing")
        ) : submitting ? (
          pill("正在提交回答…", "submitting")
        ) : (
          <motion.div
            key="card"
            layout
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            transition={CARD_SPRING}
            className="relative w-full overflow-hidden rounded-3xl bg-background shadow-lg shadow-black/5"
            data-testid="question-card"
          >
            {/* close */}
            <button
              type="button"
              onClick={onCancel}
              aria-label="关闭问题"
              title="跳过全部问题"
              className="absolute right-4 top-4 z-10 inline-flex size-7 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-50 hover:text-neutral-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-300"
              style={{ border: "1px solid var(--color-border, #e5e5e5)" }}
            >
              <X className="size-3" aria-hidden="true" />
            </button>

            {/* progress rail */}
            <div
              className="absolute inset-y-0 right-1.5 flex flex-col items-center justify-center gap-1"
              aria-hidden="true"
            >
              {questions.map((_, i) => (
                <motion.span
                  key={i}
                  layout
                  className={`w-[3px] rounded-full ${
                    i === step
                      ? "h-4 bg-neutral-500 dark:bg-neutral-400"
                      : i < step
                        ? "h-1.5 bg-neutral-300 dark:bg-neutral-600"
                        : "h-1.5 bg-neutral-200 dark:bg-neutral-700"
                  }`}
                  transition={CARD_SPRING}
                />
              ))}
            </div>

            {/* sliding question content */}
            <div className="relative overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={step}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 22 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, y: -22 }}
                  transition={
                    reduced ? { duration: 0.12 } : { duration: 0.26, ease: [0.2, 0, 0, 1] }
                  }
                  className="px-6 pb-4 pt-5"
                >
                  <p className="pr-10 text-lg font-semibold leading-7 text-neutral-900 dark:text-neutral-100">
                    <Typewriter text={q?.question ?? ""} reduced={reduced} />
                  </p>

                  {isChoice ? (
                    <div className="mt-3 flex flex-col" role="radiogroup" aria-label={q?.question}>
                      {q?.choices?.map((choice, index) => {
                        const selected = picked[step] === choice.value;
                        return (
                          <motion.button
                            key={choice.value}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={isLoading}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: revealCount > index ? 1 : 0 }}
                            transition={{ duration: reduced ? 0 : 0.18 }}
                            onClick={(event) => pickChoice(event, choice.value)}
                            className={`relative flex items-center gap-3 overflow-hidden rounded-lg px-2 py-2.5 text-left text-[15px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                              revealCount > index ? "" : "pointer-events-none"
                            } ${
                              selected
                                ? "bg-sky-100/80 text-sky-900 dark:bg-sky-500/15 dark:text-sky-200"
                                : "text-neutral-700 hover:bg-neutral-100/80 dark:text-neutral-300 dark:hover:bg-neutral-800/60"
                            }`}
                          >
                            {selected &&
                              ripples.map((ripple) => (
                                <motion.span
                                  key={ripple.id}
                                  className="pointer-events-none absolute rounded-full bg-sky-400/30"
                                  style={{ left: ripple.x, top: ripple.y, width: 8, height: 8, x: -4, y: -4 }}
                                  initial={reduced ? { opacity: 0.5 } : { scale: 0, opacity: 0.6 }}
                                  animate={reduced ? { opacity: 0 } : { scale: 90, opacity: 0 }}
                                  transition={{ duration: reduced ? 0.3 : 0.6, ease: "easeOut" }}
                                />
                              ))}
                            <span
                              className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                selected
                                  ? "border-sky-500"
                                  : "border-neutral-300 dark:border-neutral-600"
                              }`}
                              aria-hidden="true"
                            >
                              <motion.span
                                className="size-2 rounded-full bg-sky-500"
                                initial={false}
                                animate={{ scale: selected ? 1 : 0 }}
                                transition={reduced ? { duration: 0 } : CARD_SPRING}
                              />
                            </span>
                            <span className="min-w-0 flex-1">{choice.value}</span>
                          </motion.button>
                        );
                      })}
                      {/* free-text fallback */}
                      <motion.button
                        type="button"
                        role="radio"
                        aria-checked={picked[step] === OTHER}
                        disabled={isLoading}
                        initial={{ opacity: 0 }}
                        animate={{
                          opacity: revealCount > (q?.choices?.length ?? 0) ? 1 : 0,
                        }}
                        transition={{ duration: reduced ? 0 : 0.18 }}
                        onClick={() => {
                          setPick(step, OTHER);
                          setAnswer(step, "");
                        }}
                        className={`relative flex items-center gap-3 rounded-lg px-2 py-2.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                          revealCount > (q?.choices?.length ?? 0) ? "" : "pointer-events-none"
                        } ${
                          picked[step] === OTHER
                            ? "bg-sky-100/80 text-sky-900 dark:bg-sky-500/15 dark:text-sky-200"
                            : "text-neutral-700 hover:bg-neutral-100/80 dark:text-neutral-300 dark:hover:bg-neutral-800/60"
                        }`}
                      >
                        <span
                          className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            picked[step] === OTHER
                              ? "border-sky-500"
                              : "border-neutral-300 dark:border-neutral-600"
                          }`}
                          aria-hidden="true"
                        >
                          <motion.span
                            className="size-2 rounded-full bg-sky-500"
                            initial={false}
                            animate={{ scale: picked[step] === OTHER ? 1 : 0 }}
                            transition={reduced ? { duration: 0 } : CARD_SPRING}
                          />
                        </span>
                        其他（自己填写）…
                      </motion.button>
                      <AnimatePresence initial={false}>
                        {picked[step] === OTHER && (
                          <motion.div
                            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                            transition={{ duration: 0.18 }}
                            className="px-2.5 pb-1 pt-1.5"
                          >
                            <textarea
                              value={answers[step] ?? ""}
                              onChange={(event) => setAnswer(step, event.target.value)}
                              placeholder="请输入回答…"
                              rows={2}
                              className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-sky-500"
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ) : (
                    <div className="mt-2 px-0.5">
                      <textarea
                        value={answers[step] ?? ""}
                        onChange={(event) => setAnswer(step, event.target.value)}
                        placeholder={
                          q?.required === false ? "请输入回答…（选填）" : "请输入回答…"
                        }
                        rows={2}
                        autoFocus
                        className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-sky-500"
                      />
                    </div>
                  )}

                  {/* footer */}
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-xs text-neutral-400 dark:text-neutral-500">
                      问题 {step + 1} / {total}
                    </span>
                    <div className="flex items-center gap-2">
                      {isChoice && picked[step] === OTHER && (answers[step] ?? "").trim() !== "" && !isLast && (
                        <button
                          type="button"
                          onClick={advance}
                          className="inline-flex h-7 items-center rounded-full border border-sky-500 px-3 text-xs font-medium text-sky-600 transition-colors hover:bg-sky-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-sky-400"
                        >
                          下一题
                        </button>
                      )}
                      {!isChoice && !isLast && (
                        <button
                          type="button"
                          onClick={advance}
                          disabled={q?.required !== false && (answers[step] ?? "").trim() === ""}
                          className="inline-flex h-7 items-center rounded-full border border-sky-500 px-3 text-xs font-medium text-sky-600 transition-colors hover:bg-sky-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-sky-400"
                        >
                          下一题
                        </button>
                      )}
                      <motion.button
                        type="button"
                        layout
                        onClick={skip}
                        disabled={isLoading || (isLast && !canSubmit && !isChoiceSkipped(questions, picked))}
                        className={`inline-flex h-8 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-40 ${
                          isLast
                            ? "text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                            : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                        }`}
                        style={{
                          border: isLast
                            ? "1px solid rgb(14 165 233)"
                            : "1px solid var(--color-border, #e5e5e5)",
                        }}
                        data-testid={isLast ? "question-submit" : "question-skip"}
                      >
                        {isLast ? "提交" : "跳过"}
                      </motion.button>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function isChoiceSkipped(questions: AskUserQuestion[], picked: (string | null)[]) {
  // submission is always allowed for skipped choice questions — skipping is a
  // valid answer («no answer»); free-text required questions still gate it.
  return questions.every(
    (q, i) => q.type === "multiple_choice" || q.required === false || picked[i] !== null
  );
}
