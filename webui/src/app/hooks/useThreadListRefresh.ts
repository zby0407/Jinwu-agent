"use client";

import { useEffect } from "react";
import { useSWRConfig } from "swr";
import { THREADS_UPDATED_EVENT } from "@/lib/threadListEvents";

export function useThreadListRefresh(): void {
  const { mutate } = useSWRConfig();

  useEffect(() => {
    const refresh = () => {
      void mutate(
        (key) =>
          typeof key === "object" &&
          key !== null &&
          "kind" in key &&
          key.kind === "threads"
      );
    };
    window.addEventListener(THREADS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(THREADS_UPDATED_EVENT, refresh);
  }, [mutate]);
}
