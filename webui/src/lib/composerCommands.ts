export type ComposerTrigger = {
  trigger: "/" | "@";
  start: number;
  end: number;
  query: string;
};

/** Return the slash/at token currently being typed at the caret. */
export function getComposerTrigger(text: string, caret: number): ComposerTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  let start = end;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  if (start === end) return null;
  const token = text.slice(start, end);
  const trigger = token[0];
  if ((trigger !== "/" && trigger !== "@") || token.length < 1) return null;
  if (start > 0 && !/\s/.test(text[start - 1])) return null;
  return { trigger, start, end, query: token.slice(1) };
}

export function replaceComposerRange(
  text: string,
  start: number,
  end: number,
  replacement: string
): string {
  return `${text.slice(0, start)}${replacement}${text.slice(end)}`;
}
