import { parseJsonText } from "./codexMcp.ts";
import { normalizeTaskCode, stripSwarmPrefix } from "./taskLink.ts";

// jw.tasks.service.dispatch_prompt is also used for runtime binding and network
// consent. Project it for display only, keeping the original turn intact.
const prefix = "请处理以下任务，并把进度和最终结果写回任务卡片。";
const header = prefix + "\n\n任务上下文 JSON\n";
export const dispatchFooter = "请将进度和最终结果写回任务卡片。";

export interface TaskDispatch {
  taskId: string;
  code: string;
  title: string;
  context: string;
  inputs: string[];
  body: string;
}

export function parseTaskDispatch(text: string): TaskDispatch | null {
  if (!text.startsWith(prefix)) return null;
  const prompt = text.replaceAll("\r\n", "\n");
  if (!prompt.startsWith(header)) return null;
  // The serialized fields may contain braces, quotes and escaped newlines.
  const end = prompt.indexOf("\n\n请先调用 jw_task_get", header.length);
  const data = parseJsonText(prompt.slice(header.length, end < 0 ? undefined : end));
  if (!data || typeof data !== "object") return null;
  const task = data as Record<string, unknown>;
  const code = typeof task.code === "string" && normalizeTaskCode(task.code);
  if (
    !code || typeof task.task_id !== "string" || !task.task_id.trim() ||
    typeof task.dispatch_id !== "string" || !task.dispatch_id.trim() ||
    typeof task.title !== "string" || !task.title.trim() ||
    typeof task.description !== "string" || typeof task.instructions !== "string"
  ) return null;

  const title = stripSwarmPrefix(task.title.trim());
  let description = task.description.trim();
  let instructions = task.instructions.trim();
  let project = typeof task.project_id === "string" ? task.project_id : "";
  let swarm = "";
  // Only remove boilerplate from the generated branch template. Keep custom
  // Markdown, including all experiment, review and delivery sections, open.
  const branch = /^# 并行研究集群 (SWARM-\d+) — 分支 `([^`\n]+)`\n/.exec(description);
  if (branch && task.title.startsWith(`[${branch[1]}·${branch[2]}]`)) {
    swarm = branch[1];
    const projectLine = /^\*\*所属课题\*\*：`([^`\n]+)`(?:（digest `[^`\n]+`）)?（完整课题章程与置顶基准由运行环境按会话冻结前缀自动注入）\n/m.exec(description);
    if (projectLine) {
      project ||= projectLine[1];
      description = description.replace(projectLine[0], "");
    }
    description = description.slice(branch[0].length)
      .replace(`\n**本分支题目**：${title}\n`, "\n")
      .replace(/^\*\*(探索角度|并行兄弟分支（请勿重复其工作）)\*\*：/gm, "\n$&")
      .trim()
      .replace("，调用 `jw_task_complete` 提交结论与产物路径。", "，提交结论与产物路径。");
    const intro = `本任务是并行研究集群 ${swarm} 的分支 \`${branch[2]}\`。`;
    if (instructions.startsWith(intro)) instructions = instructions.slice(intro.length).trim();
  }
  const context = [
    swarm,
    project && `课题 ${project}`,
    typeof task.network === "boolean" && (task.network ? "允许联网" : "离线执行"),
  ].filter(Boolean).join(" · ");
  const inputs = Array.isArray(task.inputs) ? task.inputs
    .filter((path): path is string => typeof path === "string")
    .map(path => path.split(/[\\/]/).at(-1) || "").filter(Boolean) : [];
  const body = [
    description,
    instructions && instructions !== description && `## 派发要求\n\n${instructions}`,
  ].filter(Boolean).join("\n\n");
  return { taskId: task.task_id, code, title, context, inputs, body };
}

/** Copying a dispatch or referencing its thread must not expose the runtime prompt. */
export function taskDispatchText(task: TaskDispatch): string {
  return [
    `${task.code} ${task.title}`,
    task.context,
    task.inputs.length && `附件：${task.inputs.join("、")}`,
    task.body,
    dispatchFooter,
  ].filter(Boolean).join("\n\n");
}
