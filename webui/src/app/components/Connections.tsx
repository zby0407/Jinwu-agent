"use client";

import { Wrench } from "lucide-react";

export function Connections() {
  return (
    <main
      className="h-full min-h-0 overflow-y-auto bg-slate-50 text-slate-900"
      aria-label="连接"
    >
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-7 sm:py-7">
        <section
          aria-label="MCP 工具"
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="mb-4 flex items-start gap-3 border-b border-slate-200 pb-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
              <Wrench
                className="size-5"
                aria-hidden="true"
              />
            </span>
            <div>
              <h3 className="text-lg font-semibold tracking-tight">MCP 工具</h3>
              <p className="mt-1 text-sm text-slate-600">
                外部工具服务连接。观测数据请前往数据中心，文献订阅已归入知识库。
              </p>
            </div>
          </div>
          <p className="py-8 text-sm text-slate-500">
            独立 MCP
            工具目录尚未接入。现有工具调用与审批可在科研助手的会话中查看。
          </p>
        </section>
      </div>
    </main>
  );
}
