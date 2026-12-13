import { z } from "zod";
import type { PoolClient } from "pg";
import {
  confirmReceiptSchema,
  type ReceiptConfirmation,
  type Recognition,
} from "../lib/receipt-ocr";
import { reimbursementDraftSchema } from "../lib/reimbursement";
import { draftVersionSchema } from "../lib/travel";
import { requireBusinessActor } from "./business-auth";
import { transaction } from "./db";
import { ApiError } from "./errors";
import { lockReimbursementDraft } from "./reimbursement";
import { readAttachmentObject } from "./attachment-storage";
import { recognizeImage } from "./receipt-recognition";
import { checkOrigin, data, endpoint, jsonBody, requestToken } from "./http";

type Target = {
  token: string | undefined;
  id: string;
  attachmentId: string;
  version: number;
};
type FileRow = {
  itemId: string;
  mimeType: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
};
async function receipt(client: PoolClient, target: Target, write: boolean) {
  const { id, token, attachmentId, version } = target;
  const actor = await requireBusinessActor(token, client);
  const draft = await lockReimbursementDraft(client, id, actor.id, write);
  if (draft.version !== version)
    throw new ApiError(409, "VERSION_CONFLICT", "草稿已更改，请重新打开");
  const file = (
    await client.query<FileRow>(
      `SELECT reimbursement_item_id AS "itemId", mime_type AS "mimeType",storage_key AS "storageKey",size_bytes AS "sizeBytes",sha256
    FROM attachments WHERE app_id=$1 AND id=$2 AND reimbursement_item_id IS NOT NULL`,
      [id, attachmentId],
    )
  ).rows[0];
  if (!file) throw new ApiError(404, "NOT_FOUND", "票据不存在或无权访问");
  if (file.mimeType === "application/pdf")
    throw new ApiError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "仅支持识别 JPG 和 PNG 图片，PDF 请手动填写",
    );
  return file;
}

async function recognize(target: Target): Promise<Recognition> {
  const bytes = await transaction(async (client) =>
    readAttachmentObject(await receipt(client, target, false)),
  );
  // Do not hold an application lock or a database connection during OCR.
  const candidates = await recognizeImage(bytes);
  const status = Object.keys(candidates).length ? "recognized" : "failed";
  return transaction(async (client) => {
    await receipt(client, target, true);
    // A retry invalidates the previous attempt but retains the last confirmed values.
    const result = await client.query<{ attemptId: string }>(
      `INSERT INTO ocr_results(attachment_id,status,recognized_data) VALUES ($1,$2,$3)
     ON CONFLICT (attachment_id) DO UPDATE SET attempt_id=EXCLUDED.attempt_id,
       status=EXCLUDED.status,recognized_data=EXCLUDED.recognized_data
     RETURNING attempt_id AS "attemptId"`,
      [target.attachmentId, status, candidates],
    );
    return { attemptId: result.rows[0].attemptId, status, candidates };
  });
}

async function confirm(
  target: Target,
  input: z.infer<typeof confirmReceiptSchema>,
): Promise<ReceiptConfirmation> {
  const { id, attachmentId, version } = target;
  const { expenseDate, amount, receiptNumber, attemptId } = input;
  const confirmed = { expenseDate, amount, receiptNumber };
  return transaction(async (client) => {
    const file = await receipt(client, target, true);
    if (version === 2147483647)
      throw new ApiError(409, "VERSION_LIMIT", "申请已达到版本上限");
    await readAttachmentObject(file);
    const updated = await client.query(
      `UPDATE ocr_results SET status='confirmed',confirmed_data=$3,confirmed_at=clock_timestamp()
     WHERE attachment_id=$1 AND attempt_id=$2 AND status IN ('recognized','failed')`,
      [attachmentId, attemptId, confirmed],
    );
    if (!updated.rowCount)
      throw new ApiError(409, "OCR_STALE", "此次识别已失效，请重新识别后核对");
    const items = (
      await client.query<{ id: string; amount: string | null }>(
        "SELECT id,amount::text FROM reimbursement_items WHERE app_id=$1",
        [id],
      )
    ).rows;
    // Reuse the exact aggregate limit, including other (possibly incomplete) expense lines.
    reimbursementDraftSchema.parse({
      items: items.map((row) =>
        row.id === file.itemId ? { ...row, amount } : row,
      ),
    });
    await client.query(
      "UPDATE reimbursement_items SET expense_date=$3,amount=$4 WHERE app_id=$1 AND id=$2",
      [id, file.itemId, expenseDate, amount],
    );
    await client.query(
      "UPDATE applications SET version=version+1,updated_at=clock_timestamp() WHERE id=$1",
      [id],
    );
    return { version: version + 1, itemId: file.itemId, confirmed };
  });
}

type Context = { params: Promise<{ id: string; attachmentId: string }> };
export function receiptOcrHandler(request: Request, context: Context) {
  return endpoint(async () => {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new ApiError(400, "VALIDATION_ERROR", "不接受查询参数");
    const { id, attachmentId } = await context.params;
    const target = {
      id: z.uuid().parse(id),
      attachmentId: z.uuid().parse(attachmentId),
      token: requestToken(request),
    };
    if (request.method === "PUT") {
      const input = await jsonBody(request, confirmReceiptSchema);
      return data(await confirm({ ...target, version: input.version }, input));
    }
    const { version } = await jsonBody(request, draftVersionSchema);
    return data(await recognize({ ...target, version }));
  });
}
