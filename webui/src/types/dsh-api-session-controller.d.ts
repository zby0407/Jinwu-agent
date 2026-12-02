/**
 * The optional dsh-api-session-controller peer is only needed for host-side
 * type information inside dsh-genui's source-form embed entry. Installing the
 * controller package pulls in the full DSH server stack, so declare the small
 * structural type surface the embed renderer references instead.
 */
declare module "@deepseek-ai/dsh-api-session-controller/client" {
  import type { SessionId } from "@deepseek-ai/dsh-session/types";

  export interface SessionListState {
    ids: SessionId[];
  }
}
