import type {
  PurchaseDraft,
  PurchaseDraftInput,
} from "../../../src/lib/purchase";
import type { PurchaseAttachment } from "../../../src/lib/purchase-attachments";
import { active, api, message, preview, upload } from "../api";
import { chooseFile, write } from "../draft";
import { ask, validId } from "../ui";
import {
  amounts,
  newItem,
  newQuote,
  purchaseForm,
  purchasePayload,
} from "../purchase";

type Tap = WechatMiniprogram.TouchEvent;
const drafts = "purchase-drafts";
function attachments(id: string) {
  return drafts + "/" + id + "/attachments";
}
type Files = { items: PurchaseAttachment[]; version: number; status: string };
const form = purchaseForm();
Page({
  data: {
    form,
    summary: amounts(form),
    id: "",
    version: 0,
    source: "",
    step: 1,
    busy: false,
    blocked: false,
    error: "",
    fileCount: 0,
  },
  write,
  async onLoad({ id }: Record<string, string>) {
    if (!active() || !id) return;
    this.setData({ busy: true });
    try {
      if (!validId(id)) throw Error("草稿编号无效");
      const [draft, files] = await Promise.all([
        api<PurchaseDraft>(drafts + "/" + id),
        api<Files>(attachments(id)),
      ]);
      if (files.version !== draft.version || files.status !== "draft")
        throw Error("草稿已变更，请重新打开");
      const form = purchaseForm(draft, files.items);
      this.setData({
        form,
        summary: amounts(form),
        id,
        version: draft.version,
        source: draft.resubmissionOf || "",
        fileCount: files.items.length,
      });
    } catch (e) {
      this.setData({ blocked: true, error: message(e) });
    } finally {
      this.setData({ busy: false });
    }
  },
  field(
    e:
      | WechatMiniprogram.Input
      | WechatMiniprogram.PickerChange
      | WechatMiniprogram.SwitchChange,
  ) {
    if (this.data.busy) return;
    const { key } = e.currentTarget.dataset;
    this.setData({ ["form." + key]: e.detail.value, error: "" });
    if (/quantity|unitPrice|amount|budgetLimit|singleSource$/.test(key))
      this.recalculate();
  },
  recalculate() {
    this.setData({ summary: amounts(this.data.form), error: "" });
  },
  step(e: Tap) {
    this.setData({ step: Number(e.currentTarget.dataset.step), error: "" });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  add(e: Tap) {
    const { items, quotes } = this.data.form;
    if (e.currentTarget.dataset.kind === "items") {
      if (items.length < 100)
        this.setData({ "form.items": [...items, newItem()] });
    } else if (
      (quotes.length < 20 && !this.data.form.singleSource) ||
      !quotes.length
    )
      this.setData({ "form.quotes": [...quotes, newQuote()] });
    this.recalculate();
  },
  async removeRow(e: Tap) {
    const { kind, index } = e.currentTarget.dataset;
    const { items, quotes } = this.data.form;
    if (kind === "quotes" && quotes[index].files.length)
      return wx.showToast({ title: "请先删除该报价的附件", icon: "none" });
    if (
      !(await ask(
        "删除" + (kind === "items" ? "明细" : "报价"),
        "确定删除第 " + (Number(index) + 1) + " 条吗？",
      ))
    )
      return;
    if (kind === "items")
      this.setData({
        "form.items": items.filter((_, i) => i !== Number(index)),
      });
    else
      this.setData({
        "form.quotes": quotes.filter((_, i) => i !== Number(index)),
      });
    this.recalculate();
  },
  select(e: Tap) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({
      "form.quotes": this.data.form.quotes.map((q, i) => ({
        ...q,
        selected: i === index,
      })),
    });
    this.recalculate();
  },
  async persist(validated?: PurchaseDraftInput) {
    const { id, version, form } = this.data;
    const fields = validated ?? purchasePayload(form, false);
    const draft = id
      ? await api<PurchaseDraft>(drafts + "/" + id, "PUT", {
          ...fields,
          version,
        })
      : await api<PurchaseDraft>(drafts, "POST", fields);
    const saved = purchaseForm(
      draft,
      form.quotes.flatMap((q) => q.files),
    );
    this.setData({
      id: draft.id,
      version: draft.version,
      form: saved,
      summary: amounts(saved),
    });
    return draft;
  },
  save() {
    return this.write(async () => {
      await this.persist();
      wx.showToast({ title: "草稿已保存" });
    });
  },
  remove() {
    return this.write(async () => {
      if (
        !(await ask(
          "删除采购草稿",
          "采购明细、报价和所有附件将一并删除，确定继续吗？",
        ))
      )
        return;
      await api(drafts + "/" + this.data.id, "DELETE", {
        version: this.data.version,
      });
      this.setData({ blocked: true });
      wx.switchTab({ url: "/pages/mine" });
    });
  },
  attach(e: Tap) {
    return this.write(async () => {
      const index = Number(e.currentTarget.dataset.index);
      const file = await chooseFile();
      const draft = await this.persist();
      const quote = this.data.form.quotes[index];
      const result = await upload<{
        version: number;
        attachment: PurchaseAttachment;
      }>(
        drafts + "/" + draft.id + "/quotes/" + quote.id + "/attachments",
        file,
        { version: String(draft.version) },
      );
      this.setData({
        ["form.quotes[" + index + "].files"]: [
          ...quote.files,
          result.attachment,
        ],
        version: result.version,
        fileCount: this.data.fileCount + 1,
      });
    });
  },
  removeFile(e: Tap) {
    return this.write(async () => {
      const { index, id } = e.currentTarget.dataset;
      if (!(await ask("删除附件", "确定删除该报价附件吗？"))) return;
      const result = await api<{ version: number }>(
        attachments(this.data.id) + "/" + id,
        "DELETE",
        { version: this.data.version },
      );
      this.setData({
        ["form.quotes[" + index + "].files"]: this.data.form.quotes[
          index
        ].files.filter((f) => f.id !== id),
        version: result.version,
        fileCount: this.data.fileCount - 1,
      });
    });
  },
  preview(e: Tap) {
    const { id, pdf } = e.currentTarget.dataset;
    return preview(attachments(this.data.id) + "/" + id + "/content", pdf);
  },
  submit() {
    return this.write(async () => {
      const fields = purchasePayload(this.data.form, true);
      const chosen = fields.quotes.find((q) => q.selected)!;
      if (
        !(await ask(
          "提交采购申请",
          "预计 ¥ " +
            this.data.summary.total +
            "，拟选 " +
            chosen.supplierName +
            (fields.singleSource ? "（单一来源）" : "") +
            "。由部门负责人和企业负责人依次审批。",
        ))
      )
        return;
      const draft = await this.persist(fields);
      await api(drafts + "/" + draft.id + "/submit", "POST", {
        version: draft.version,
      });
      this.setData({ blocked: true });
      wx.redirectTo({ url: "/pages/detail?type=purchase&id=" + draft.id });
    });
  },
});
