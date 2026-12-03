/* Ranked/verified candidate bundle shared by evidence + final answer phases. */
import type { Plan, Discovery, PriceComparison, ReviewSummary, Ranking } from "@/lib/agents/schemas";
import type { ProductListing } from "@/lib/agents/product-source";

export interface Bundle {
  plan?: Plan;
  discovery?: Discovery;
  price?: PriceComparison;
  reviews?: ReviewSummary;
  ranking?: Ranking;
  /** Web-search leads (titles/URLs/snippets) from the single shared Tavily search. */
  webLeads?: ProductListing[];
}
