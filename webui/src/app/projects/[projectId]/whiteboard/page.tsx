"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";

const Board = dynamic(
  async () => {
    Object.assign(window, { EXCALIDRAW_ASSET_PATH: "/excalidraw/" });
    return import("./Board");
  },
  { ssr: false, loading: () => <p className="p-6 text-sm">正在载入白板…</p> }
);

export default function WhiteboardPage() {
  const projectId = useParams<{ projectId: string }>()?.projectId;
  if (!projectId) return null;
  return (
    <Board
      key={projectId}
      projectId={projectId}
    />
  );
}
