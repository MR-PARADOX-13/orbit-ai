/* Ranked/verified candidate bundle shared by evidence + final answer phases. */
import type { Plan, Discovery, PriceComparison, ReviewSummary, Ranking } from "@/lib/agents/schemas";

export interface Bundle {
  plan?: Plan;
  discovery?: Discovery;
  price?: PriceComparison;
  reviews?: ReviewSummary;
  ranking?: Ranking;
}
