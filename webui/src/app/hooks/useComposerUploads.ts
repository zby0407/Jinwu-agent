import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { bindThreadWorkspace } from "@/lib/workspaceBinding.js";

export interface UploadedWorkspaceFile {
  name: string;
  path: string;
  size: number;
}

interface UploadSession {
  id: string;
  tail: Promise<UploadedWorkspaceFile[]>;
}

export function useComposerUploads(
  threadId: string | null,
  reserveWorkspaceThreadId: () => string,
  projectId: string,
  setWorkspaceDir: (dir: string) => void
) {
  const session = useRef<UploadSession | null>(null);
  const [pendingFiles, setPendingFiles] = useState<UploadedWorkspaceFile[]>([]);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [boundThreadId, setBoundThreadId] = useState(threadId);

  useLayoutEffect(() => {
    setPendingFiles([]);
    setIsUploadingFiles(false);
    setBoundThreadId(threadId);
    return () => {
      session.current = null;
    };
  }, [threadId]);

  const uploadWorkspaceFiles = useCallback(
    (files: File[], options?: { silent?: boolean }) => {
      if (!files.length) return Promise.resolve([]);
      const current = session.current ??= {
        id: reserveWorkspaceThreadId(),
        tail: Promise.resolve<UploadedWorkspaceFile[]>([]),
      };
      setIsUploadingFiles(true);
      const upload = current.tail.then(async (): Promise<UploadedWorkspaceFile[]> => {
        if (current !== session.current) return [];
        try {
          const binding = await bindThreadWorkspace(current.id, undefined, projectId);
          if (current !== session.current) return [];
          if (!binding?.workspace) throw new Error("无法绑定任务工作区。");
          setWorkspaceDir(binding.workspace);
          setBoundThreadId(current.id);
          const formData = new FormData();
          files.forEach((file) => formData.append("files", file));
          const response = await fetch(
            `/api/workspace/upload?${new URLSearchParams({ threadId: current.id })}`,
            { method: "POST", body: formData }
          );
          const data = (await response.json()) as {
            files?: UploadedWorkspaceFile[];
            error?: string;
          };
          if (current !== session.current) return [];
          const uploaded = data.files;
          if (!response.ok || !uploaded?.length) {
            throw new Error(data.error || "文件上传失败。");
          }
          setPendingFiles((pending) => [...pending, ...uploaded]);
          window.dispatchEvent(new CustomEvent("jw:workspace-upload", { detail: { threadId: current.id } }));
          if (!options?.silent) {
            toast.success(`已将 ${uploaded.length} 个文件上传到工作区。`);
          }
          return uploaded;
        } catch (error) {
          if (current === session.current) {
            toast.error(error instanceof Error ? error.message : "文件上传失败。");
          }
          return [];
        } finally {
          if (current === session.current && current.tail === upload) {
            setIsUploadingFiles(false);
          }
        }
      });
      current.tail = upload;
      return upload;
    },
    [projectId, reserveWorkspaceThreadId, setWorkspaceDir]
  );

  return { pendingFiles, setPendingFiles, isUploadingFiles, uploadWorkspaceFiles, boundThreadId };
}
