"use client";

import Image from "next/image";
import { useState } from "react";
import type { ReimbursementAttachment } from "@/lib/reimbursement-attachments";
import {
  confirmReceiptSchema,
  type Recognition,
  type ReceiptFields,
} from "@/lib/receipt-ocr";
import { Field, Notice } from "./ui";
import { TravelDialog } from "./travel-common";

export type Review = { file: ReimbursementAttachment; result: Recognition };

export function ReceiptReview({
  review,
  version,
  current,
  line,
  busy,
  error,
  close,
  retry,
  confirm,
}: {
  review: Review;
  version: number;
  current: ReceiptFields;
  line: number;
  busy: boolean;
  error: string;
  close: () => void;
  retry: () => void;
  confirm: (fields: ReceiptFields) => void;
}) {
  const {
    file,
    result: { candidates, status, attemptId },
  } = review;
  const [loaded, setLoaded] = useState(false);
  const [invalid, setInvalid] = useState("");
  const [imageError, setImageError] = useState(false);
  const url = `/api/reimbursement-drafts/${file.appId}/attachments/${file.id}/content?disposition=inline`;
  return (
    <TravelDialog title="核对票据" busy={busy} close={close}>
      <p className="hint">
        费用 {line} · {file.originalName}
      </p>
      <div className="receipt-review">
        <a href={url} target="_blank" rel="noreferrer" aria-label="查看原图">
          <Image
            unoptimized
            src={url}
            alt="票据原图"
            width={780}
            height={820}
            onLoad={() => setLoaded(true)}
            onError={() => setImageError(true)}
          />
          {imageError ? "原图读取失败，请关闭后重试" : "点击查看原图 ↗"}
        </a>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const parsed = confirmReceiptSchema.safeParse({
              version,
              attemptId,
              ...Object.fromEntries(form),
            });
            if (!parsed.success) {
              setInvalid(parsed.error.issues[0].message);
              return;
            }
            setInvalid("");
            confirm({
              expenseDate: parsed.data.expenseDate,
              amount: parsed.data.amount,
              receiptNumber: parsed.data.receiptNumber,
            });
          }}
        >
          <div className="section-heading">
            <h3>{status === "failed" ? "手动录入" : "识别结果"}</h3>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={retry}
            >
              重新识别
            </button>
          </div>
          <p className="hint">
            {status === "failed"
              ? "未识别出可用字段，请对照原图手动填写。"
              : "请逐项核对。未识别的字段保留原值。"}
          </p>
          <Field
            name="ocrDate"
            label="费用日期"
            hint={candidates.expenseDate ? "来自票据" : "请核对日期"}
          >
            <input
              id="ocrDate"
              type="date"
              name="expenseDate"
              defaultValue={candidates.expenseDate ?? current.expenseDate}
              required
              disabled={busy}
            />
          </Field>
          <Field
            name="ocrAmount"
            label="金额（元）"
            hint={candidates.amount ? "来自票据" : "请核对金额"}
          >
            <input
              id="ocrAmount"
              name="amount"
              inputMode="decimal"
              defaultValue={candidates.amount ?? current.amount}
              required
              disabled={busy}
            />
          </Field>
          <Field name="ocrNumber" label="票据号码（选填）">
            <input
              id="ocrNumber"
              name="receiptNumber"
              maxLength={100}
              defaultValue={candidates.receiptNumber ?? current.receiptNumber}
              disabled={busy}
            />
          </Field>
          <p className="hint">
            确认后将替换并保存费用 {line}{" "}
            的日期、金额和本张票据号码。其他修改仍需保存草稿。
          </p>
          {(invalid || error) && <Notice error>{invalid || error}</Notice>}
          <button
            className="button primary"
            disabled={busy || !loaded || imageError}
          >
            {busy ? "处理中…" : "确认并填入"}
          </button>
        </form>
      </div>
    </TravelDialog>
  );
}
