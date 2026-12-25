import type { Transaction, TransactionCreateInput } from "@/types";
import { apiGet } from "./api";
import { postOnce } from "./posting";

export const transactionsService = {
  async list(): Promise<Transaction[]> {
    const rows = await apiGet<Transaction[]>("/transactions");
    return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  },

  async create(
    input: TransactionCreateInput,
    operator: { id: string; ecosystemId?: string | null },
  ): Promise<Transaction> {
    return postOnce<Transaction>("/transactions", input, operator);
  },
};
