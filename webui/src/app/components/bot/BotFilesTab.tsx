"use client";

import { useMemo, useState } from "react";
import { ChevronRight, FileText } from "@/components/kubai-icons";
import { WorkspacePanel } from "@/app/components/WorkspacePanel";
import type { BotDeliverable } from "@/lib/bot";

export function BotFilesTab({
  deliveries,
  onSelectTask,
}: {
  deliveries: BotDeliverable[];
  onSelectTask: (taskId: string) => void;
}) {
  const [previewExpanded, setPreviewExpanded] = useState(false);

  const deliveryArtifacts = useMemo(() => {
    const items: Array<{
      key: string;
      taskId: string;
      taskCode: string;
      taskTitle: string;
      label: string;
      path: string;
    }> = [];
    for (const delivery of deliveries) {
      for (const artifact of delivery.result.artifacts) {
        items.push({
          key: `${delivery.task_id}:${artifact.id}`,
          taskId: delivery.task_id,
          taskCode: delivery.code,
          taskTitle: delivery.title,
          label: artifact.label || artifact.filename,
          path: artifact.path || artifact.filename,
        });
      }
    }
    return items;
  }, [deliveries]);

  return (
    <div className="bot-files-tab" data-testid="bot-files-tab">
      {!previewExpanded && deliveryArtifacts.length > 0 && (
        <section className="bot-rail-section bot-files-deliveries" aria-label="交付文件">
          <div className="bot-rail-section-head">
            <h2>交付产物</h2>
            <span className="bot-rail-section-count">{deliveryArtifacts.length}</span>
          </div>
          <div className="bot-rail-list">
            {deliveryArtifacts.slice(0, 6).map((item) => (
              <button
                key={item.key}
                type="button"
                className="bot-memory-card"
                onClick={() => onSelectTask(item.taskId)}
                title={`${item.taskCode} · ${item.path}`}
              >
                <span className="bot-memory-card-icon">
                  <FileText size={14} aria-hidden="true" />
                </span>
                <span className="bot-memory-card-main">
                  <span className="bot-memory-card-title">{item.label}</span>
                  <span className="bot-memory-card-desc">
                    {item.taskCode} · {item.taskTitle}
                  </span>
                </span>
                <ChevronRight size={13} className="bot-rail-chevron" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="bot-files-workspace">
        <WorkspacePanel
          previewExpanded={previewExpanded}
          onPreviewExpandedChange={setPreviewExpanded}
        />
      </div>
    </div>
  );
}
