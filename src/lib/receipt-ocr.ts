import { z } from "zod";
import { receiptNumberSchema } from "./reimbursement-attachments";
import { expenseDateSchema, expenseAmountSchema } from "./reimbursement";
import { draftVersionSchema } from "./travel";

export const confirmReceiptSchema = draftVersionSchema.extend({
  attemptId: z.uuid(),
  expenseDate: expenseDateSchema,
  amount: expenseAmountSchema,
  receiptNumber: receiptNumberSchema,
});

export type ReceiptFields = Omit<
  z.infer<typeof confirmReceiptSchema>,
  "version" | "attemptId"
>;
export type Recognition = {
  attemptId: string;
  status: "recognized" | "failed";
  candidates: Partial<ReceiptFields>;
};
export type ReceiptConfirmation = {
  version: number;
  itemId: string;
  confirmed: ReceiptFields;
};

// Keep only structured candidates. Never guess a date from an invoice number,
// or a payable total from an arbitrary line item.
export function extractReceipt(text: string) {
  const fields: Partial<ReceiptFields> = {};
  const lines = text
    .normalize("NFKC")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ""));
  let rank = 0;
  for (const line of lines) {
    const date = line.match(
      /(?:^|\D)((?:19|20)\d{2})[-年/.](\d{1,2})[-月/.](\d{1,2})(?!\d)/,
    );
    if (date && !fields.expenseDate) {
      const parsed = expenseDateSchema.safeParse(
        [date[1], date[2].padStart(2, "0"), date[3].padStart(2, "0")].join("-"),
      );
      if (parsed.success) fields.expenseDate = parsed.data;
    }
    const number = line.match(
      /(?:发票号(?:码)?|票据号(?:码)?|收据号(?:码)?|小票号|(?:invoice|receipt)(?:no\.?|number|#)|^no\.)[:#-]?([a-z0-9-]{4,100})(?![a-z0-9-])/i,
    );
    if (number && /\d/.test(number[1])) fields.receiptNumber ??= number[1];

    const priority = /价税合计|小写|实付|应付|grandtotal|amountdue/i.test(line)
      ? 3
      : /合计|总计|总额|^(?:total|amount)|^金额/i.test(line)
        ? 2
        : /^[¥$]/.test(line)
          ? 1
          : 0;
    if (priority <= rank) continue;
    const value = line.match(
      /(?:^|[^\d.,-])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:元|CNY|RMB|USD)?$/i,
    )?.[1];
    if (!value) continue;
    const parsed = expenseAmountSchema.safeParse(value.replace(/,/g, ""));
    if (parsed.success) {
      fields.amount = parsed.data;
      rank = priority;
    }
  }
  return fields;
}
