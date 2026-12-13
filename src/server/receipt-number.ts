// The upload record is immutable. A new OCR attempt must not expose unconfirmed data.
export const effectiveReceiptNumber = `COALESCE(
  (SELECT confirmed_data->>'receiptNumber' FROM ocr_results WHERE attachment_id=attachments.id),
  receipt_number
)`;
