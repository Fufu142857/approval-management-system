import type {
  ReimbursementDraft,
  ReimbursementDraftInput,
  ReimbursementLinkSummary,
} from "../../src/lib/reimbursement";
import type { ReimbursementAttachment } from "../../src/lib/reimbursement-attachments";
import { categoryNames } from "./ui";

export type FileRecord = ReimbursementAttachment;
export type Link = ReimbursementLinkSummary;
export type Draft = ReimbursementDraft;
export type Row = ReimbursementDraftInput["items"][number] & {
  key: string;
  files: FileRecord[];
  number: string;
};
export const categories = Object.keys(
  categoryNames,
) as (keyof typeof categoryNames)[];
let key = 0;
export function newRow(): Row {
  return {
    key: "new" + ++key,
    category: null,
    expenseDate: null,
    purpose: "",
    amount: null,
    noReceipt: false,
    noReceiptReason: "",
    number: "",
    files: [],
  };
}
export function empty() {
  return {
    id: "",
    version: 0,
    title: "",
    description: "",
    remarks: "",
    independentReason: "",
    links: [] as Link[],
    items: [newRow()],
  };
}
export function fromDraft(d: Draft, files: FileRecord[]) {
  return {
    id: d.id,
    version: d.version,
    title: d.title,
    description: d.description,
    remarks: d.remarks,
    independentReason: d.independentReason,
    links: d.linkedApplications as Link[],
    items: d.items.map((row) => ({
      ...row,
      key: row.id,
      number: "",
      files: files.filter((f) => f.itemId === row.id),
    })),
  };
}
export function payload(
  form: ReturnType<typeof empty>,
  submit: boolean,
): ReimbursementDraftInput {
  if (submit) {
    if (!form.title.trim() || !form.description.trim())
      throw Error("请填写标题和报销说明");
    if (!form.links.length && !form.independentReason.trim())
      throw Error("请关联已批准申请或填写独立报销原因");
    if (!form.items.length) throw Error("请添加费用明细");
  }
  let cents = 0;
  const items = form.items.map((row, i) => {
    const {
      id,
      category,
      expenseDate,
      purpose,
      amount,
      noReceipt,
      noReceiptReason,
    } = row;
    const prefix = "第 " + (i + 1) + " 项";
    if (amount) {
      if (!/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(amount))
        throw Error(prefix + "金额应为最多两位小数的正数");
      const [whole, fraction = ""] = amount.split(".");
      const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (!value) throw Error(prefix + "金额必须大于零");
      cents += value;
      if (cents > 99999999999999) throw Error("报销合计超过上限");
    }
    if (submit) {
      if (!category || !expenseDate || !purpose.trim() || !amount)
        throw Error(prefix + "费用信息不完整");
      if (noReceipt ? !noReceiptReason.trim() : !row.files.length)
        throw Error(prefix + "请上传票据或填写无票原因");
    }
    return {
      ...(id ? { id } : {}),
      category,
      expenseDate,
      purpose,
      amount: amount || null,
      noReceipt,
      noReceiptReason: noReceipt ? noReceiptReason : "",
    };
  });
  return {
    title: form.title,
    description: form.description,
    remarks: form.remarks,
    independentReason: form.independentReason,
    linkedApplicationIds: form.links.map((l) => l.id),
    items,
  };
}

export async function chooseFile() {
  const choice = await wx.showActionSheet({
    itemList: ["拍照", "从相册选择", "从微信聊天选择图片或 PDF"],
  });
  if (choice.tapIndex === 2) {
    const result = await wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "png", "jpg", "jpeg"],
    });
    return result.tempFiles[0].path;
  }
  const result = await wx.chooseMedia({
    count: 1,
    mediaType: ["image"],
    sourceType: [choice.tapIndex === 0 ? "camera" : "album"],
    sizeType: ["compressed"],
  });
  return result.tempFiles[0].tempFilePath;
}
