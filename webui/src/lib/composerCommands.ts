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

export type ProjectExpert = { name: string; description: string; alias: string };

const projectExperts: ProjectExpert[] = [
  ["规划", "拆解问题，制定通用和太阳物理研究计划", "planner"],
  ["文献", "检索文献与知识库，分析科研影响力，撰写论文和报告", "literature"],
  ["数据", "采集、整合和分析科学数据，核查来源、质量与太阳周期", "data"],
  ["假设", "提出可检验的假设和反例", "hypothesis"],
  ["实验", "编写和调试代码，设计、执行并验证实验", "experiment"],
  ["独审", "独立盲审与复算，审查研究各阶段的证据和结论", "critic"],
  ["Excelidraw", "共绘项目白板，沿已有图形续画，把改动、进度与结果接到对应分支", "excalidraw"],
].map(([name, description, alias]) => ({ name, description, alias }));

export function projectExpertItems(query: string, roster = projectExperts) {
  const prefix = query.toLowerCase();
  return roster
    .filter(({ name, alias }) => name.toLowerCase().startsWith(prefix) || alias.startsWith(prefix))
    .map(({ name, description, alias }) => ({
      id: `expert:${alias}`,
      label: `@${name}`,
      group: "课题专家",
      description,
    }));
}

export function hasExpertMention(text: string, roster = projectExperts) {
  return roster.some(({ name }) => text.includes(`@${name}`) || text.includes(`＠${name}`));
}

const feedbackBoundary = /\r?\n\r?\n(?=引用(?:内容|片段 1)：\r?\n> |请根据以下(?:文本批注修改上述回复|图片批注(?:（图 1）)?修改图像)：|文件(?:引用|批注)（|Workspace files uploaded for this request:\r?\n- )/;

export function parseSwarmCommand(text: string): "empty" | "task" | null {
  const input = text.trim();
  const prefix = swarmCommandPrefix.exec(input);
  if (!prefix) return null;
  const [task] = input.slice(prefix[0].length).split(feedbackBoundary, 1);
  return task.trim() && !task.trimStart().startsWith(">") ? "task" : "empty";
}

/** Return the slash/at token currently being typed at the caret. */
export function getComposerTrigger(text: string, caret: number, roster = projectExperts): ComposerTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const alias = /^(\s*)\/[ \t]+([a-z]+)$/i.exec(text.slice(0, end));
  if (alias && "swarm".startsWith(alias[2].toLowerCase())) {
    return { trigger: "/", start: alias[1].length, end, query: alias[2], swarmAlias: true };
  }
  // Chinese questions and lists often omit whitespace around a mention.
  const at = /(?:^|[^a-zA-Z0-9_./+%\\@-])[@＠]([^\s@＠]*)$/.exec(text.slice(0, end));
  if (at && projectExpertItems(at[1], roster).length) {
    return { trigger: "@", start: end - at[1].length - 1, end, query: at[1] };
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
