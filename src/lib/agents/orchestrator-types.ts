/* Shared chat-history type fed to agents (bounded trimming elsewhere). */
export interface LLMHistoryItem {
  role: "user" | "assistant";
  content: string;
}
