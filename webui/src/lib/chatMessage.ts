export interface ChatMessage {
  id?: string;
  type: string;
  content?: unknown;
  name?: string;
  tool_calls?: { id?: string; name?: string; args?: unknown }[];
  tool_call_id?: string;
  additional_kwargs?: Record<string, any>;
  response_metadata?: Record<string, any>;
  status?: string;
  withdrawn?: boolean;
  [key: string]: any;
}
