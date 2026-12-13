import type { PurchaseDraft, PurchaseDraftInput } from "../../src/lib/purchase";
import type { PurchaseAttachment } from "../../src/lib/purchase-attachments";

let nextKey = 0;
export function newItem() {
  return {
    key: ++nextKey,
    name: "",
    specification: "",
    quantity: null,
    unit: "",
    unitPrice: null,
  };
}
export function newQuote() {
  return {
    key: ++nextKey,
    supplierName: "",
    quoteDate: null,
    amount: null,
    basis: "",
    purchaseUrl: "",
    isOnline: false,
    selected: false,
    files: [] as PurchaseAttachment[],
  };
}
type Form = Omit<PurchaseDraftInput, "items" | "quotes"> & {
  items: (PurchaseDraftInput["items"][number] & { key: number })[];
  quotes: (PurchaseDraftInput["quotes"][number] & {
    key: number;
    files: PurchaseAttachment[];
  })[];
};
export function purchaseForm(
  draft?: PurchaseDraft,
  files: PurchaseAttachment[] = [],
): Form {
  return {
    title: draft?.title ?? "",
    reason: draft?.reason ?? "",
    expectedDate: draft?.expectedDate ?? null,
    budgetLimit: draft?.budgetLimit ?? null,
    project: draft?.project ?? "",
    remarks: draft?.remarks ?? "",
    singleSource: draft?.singleSource ?? false,
    singleSourceReason: draft?.singleSourceReason ?? "",
    selectionReason: draft?.selectionReason ?? "",
    items: draft
      ? draft.items.map(
          ({ id, name, specification, quantity, unit, unitPrice }) => ({
            key: ++nextKey,
            id,
            name,
            specification,
            quantity,
            unit,
            unitPrice,
          }),
        )
      : [newItem()],
    quotes: draft
      ? draft.quotes.map((q) => ({
          ...q,
          key: ++nextKey,
          files: files.filter((f) => f.quoteId === q.id),
        }))
      : [newQuote()],
  };
}

function scaled(value: string | null, quantity = false) {
  const pattern = quantity
    ? /^(0|[1-9]\d{0,8})(\.\d{1,3})?$/
    : /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;
  if (!value || !pattern.test(value)) return null;
  const [whole, part = ""] = value.split(".");
  return Number(whole + part.padEnd(quantity ? 3 : 2, "0"));
}
function money(value: number) {
  return Math.floor(value / 100) + "." + String(value % 100).padStart(2, "0");
}
const limit = 99999999999999;
export function amounts(form: Form) {
  let sum = 0;
  const lines = form.items.map((item) => {
    const qty = scaled(item.quantity, true),
      price = scaled(item.unitPrice);
    if (!qty || !price) return null;
    // Split before multiplying so a valid line stays within safe integers on WeChat.
    const fraction = qty % 1000;
    const cents =
      Math.floor(qty / 1000) * price +
      fraction * Math.floor(price / 1000) +
      Math.floor((fraction * (price % 1000) + 500) / 1000);
    sum += cents;
    return cents > limit ? null : money(cents);
  });
  const total =
    lines.length && lines.every(Boolean) && sum <= limit ? money(sum) : null;
  const budget = scaled(form.budgetLimit);
  const chosen = form.quotes.find((q) => q.selected);
  const price = scaled(chosen?.amount ?? null);
  const bids = form.quotes.map((q) => scaled(q.amount));
  let comparison = "";
  if (!form.singleSource && form.quotes.length > 1 && chosen) {
    if (!price || !bids.every(Boolean))
      comparison = "报价金额不全，无法判断最低价";
    else if (bids.some((b) => b !== null && b < price))
      comparison = "拟选报价不是最低价，请说明选择理由";
    else comparison = "已选最低报价";
  }
  return {
    lines,
    total,
    comparison,
    overflow: sum > limit,
    overBudget:
      budget !== null &&
      ((total !== null && sum > budget) || (price !== null && price > budget)),
  };
}

export function purchasePayload(
  form: Form,
  submit: boolean,
): PurchaseDraftInput {
  const { items, quotes, ...fields } = form;
  const summary = amounts(form);
  if (form.budgetLimit && scaled(form.budgetLimit) === null)
    throw Error("预算上限最多 12 位整数和 2 位小数");
  if (summary.overflow) throw Error("采购金额超出上限");
  if (submit) {
    if (
      !form.title.trim() ||
      !form.reason.trim() ||
      !form.expectedDate ||
      !form.budgetLimit
    )
      throw Error("请补全标题、采购原因、期望到货日和预算上限");
    if (!items.length) throw Error("至少填写一条采购明细");
    if (summary.overBudget) throw Error("采购总额和拟选报价均不得超过预算上限");
    if (form.singleSource) {
      if (quotes.length !== 1 || !form.singleSourceReason.trim())
        throw Error("单一来源须保留一家报价并说明原因");
    } else if (quotes.length < 2)
      throw Error("至少提供两家报价，或声明单一来源并说明原因");
  }
  const names = new Set<string>();
  const input = {
    ...fields,
    budgetLimit: form.budgetLimit || null,
    items: items.map((row, i) => {
      const label = "明细 " + (i + 1);
      if (row.quantity && !scaled(row.quantity, true))
        throw Error(label + " 数量须为正数，最多 9 位整数和 3 位小数");
      if (row.unitPrice && !scaled(row.unitPrice))
        throw Error(label + " 单价须为正数，最多 12 位整数和 2 位小数");
      if (
        submit &&
        (!row.name.trim() ||
          !row.specification.trim() ||
          !row.unit.trim() ||
          !summary.lines[i] ||
          summary.lines[i] === "0.00")
      )
        throw Error(label + " 请填全各项，小计至少为 0.01 元");
      return {
        id: row.id,
        name: row.name,
        specification: row.specification,
        unit: row.unit,
        quantity: row.quantity || null,
        unitPrice: row.unitPrice || null,
      };
    }),
    quotes: quotes.map((q, i) => {
      const label = "报价 " + (i + 1);
      if (q.amount && !scaled(q.amount))
        throw Error(label + " 金额须为正数，最多 12 位整数和 2 位小数");
      if (
        q.purchaseUrl.trim() &&
        !/^https?:\/\/[^/\s@?#]+(?:[/?#]\S*)?$/i.test(q.purchaseUrl.trim())
      )
        throw Error(label + " 请填写不含账号密码的 HTTP(S) 链接");
      if (submit) {
        const name = q.supplierName.trim().normalize("NFKC").toLowerCase();
        if (!name || !q.quoteDate)
          throw Error(label + " 请填写供应商及报价日期");
        if (names.has(name)) throw Error("供应商不能重复");
        names.add(name);
        if (!q.amount && !q.basis.trim())
          throw Error(label + " 请填写报价金额或明细说明");
        if (!q.basis.trim() && !q.files.length)
          throw Error(label + " 请填写报价依据或上传附件");
        if (
          q.isOnline &&
          (!q.purchaseUrl.trim() ||
            !q.files.some(
              (f) => f.mimeType === "image/png" || f.mimeType === "image/jpeg",
            ))
        )
          throw Error(
            label + " 线上采购须提供购买链接和该报价的 JPG 或 PNG 截图",
          );
      }
      return {
        id: q.id,
        supplierName: q.supplierName,
        quoteDate: q.quoteDate,
        amount: q.amount || null,
        basis: q.basis,
        purchaseUrl: q.purchaseUrl,
        isOnline: q.isOnline,
        selected: q.selected,
      };
    }),
  };
  if (
    submit &&
    (quotes.filter((q) => q.selected).length !== 1 ||
      !form.selectionReason.trim())
  )
    throw Error("请选择一家供应商并说明理由");
  return input;
}
