export type ComposerTrigger = {
  trigger: "/" | "@";
  start: number;
  end: number;
  query: string;
  swarmAlias?: boolean;
};

export const swarmCommandPrefix = /^\/[ \t]*swarm(?=\s|$)/i;
export const goalCommandPrefix = /^\/goal(?=\s|$)/;
export const infoCommandPattern = /^\/(usage|mcp|skills|memories|copy)$/;

const feedbackBoundary = /\r?\n\r?\n(?=引用(?:内容|片段 1)：\r?\n> |请根据以下(?:文本批注修改上述回复|图片批注(?:（图 1）)?修改图像)：|文件(?:引用|批注)（|Workspace files uploaded for this request:\r?\n- )/;

export function parseSwarmCommand(text: string): "empty" | "task" | null {
  const input = text.trim();
  const prefix = swarmCommandPrefix.exec(input);
  if (!prefix) return null;
  const [task] = input.slice(prefix[0].length).split(feedbackBoundary, 1);
  return task.trim() && !task.trimStart().startsWith(">") ? "task" : "empty";
}

/** Return the slash/at token currently being typed at the caret. */
export function getComposerTrigger(text: string, caret: number): ComposerTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const alias = /^(\s*)\/[ \t]+([a-z]+)$/i.exec(text.slice(0, end));
  if (alias && "swarm".startsWith(alias[2].toLowerCase())) {
    return { trigger: "/", start: alias[1].length, end, query: alias[2], swarmAlias: true };
  }
  let start = end;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  if (start === end) return null;
  const token = text.slice(start, end);
  const trigger = token[0];
  if ((trigger !== "/" && trigger !== "@") || token.length < 1) return null;
  if (trigger === "/") {
    const swarm = parseSwarmCommand(text);
    if (swarm === "task" || (!swarm && /^\/swarm/i.test(token))) return null;
  }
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
