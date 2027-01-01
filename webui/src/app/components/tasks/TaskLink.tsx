"use client";

import { createContext, useContext, type ReactNode } from "react";
import { dispatchTaskLink, type TaskReference } from "@/lib/taskLink";

export const inlineReferenceClass = "-mx-0.5 inline-flex items-baseline whitespace-nowrap rounded px-1 font-medium text-primary underline decoration-primary/45 underline-offset-2 transition-colors hover:bg-primary/10 hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const TaskReferences = createContext<readonly TaskReference[]>([]);
export const TaskReferenceProvider = TaskReferences.Provider;

export function TaskLink({ code, taskId, children, className }: {
  code: string;
  taskId?: string | null;
  children: ReactNode;
  className?: string;
}) {
  const task = useContext(TaskReferences).find(ref => ref.code === code);
  const id = taskId ?? task?.taskId;
  return (
    <a
      className={className}
      data-task-code={code}
      title={task?.title ? `${code} · ${task.title}` : `打开任务 ${code}`}
      href={id ? `?view=tasks&taskId=${encodeURIComponent(id)}` : `?view=tasks&taskCode=${code}`}
      onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        dispatchTaskLink(code, id);
      }}
    >
      {children}
    </a>
  );
}
