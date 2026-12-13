import { chooseFile, write } from "../draft";
import type {
  Recognition,
  ReceiptFields,
  ReceiptConfirmation,
} from "../../../src/lib/receipt-ocr";
import { active, api, download, message, preview, upload } from "../api";
import { ask, categoryNames, validId } from "../ui";
import {
  categories,
  empty,
  fromDraft,
  newRow,
  payload,
  type Link,
  type Draft,
  type FileRecord,
} from "../expense";

type Review = {
  index: number;
  fileIndex: number;
  image: string;
  url: string;
  result: Recognition;
  fields: ReceiptFields;
};
const path = "reimbursement-drafts";
type Tap = WechatMiniprogram.TouchEvent;
Page({
  data: {
    form: empty(),
    review: null as Review | null,
    reading: "",
    busy: false,
    blocked: false,
    error: "",
    count: 0,
    categoryNames,
    labels: Object.values(categoryNames),
    categoryIndex: Object.fromEntries(categories.map((key, i) => [key, i])),
    options: [] as Link[],
    search: "",
    picking: false,
    more: false,
    linkPage: 1,
  },
  async onLoad({ id }: Record<string, string>) {
    if (!active()) return;
    if (!id) return;
    this.setData({ busy: true });
    try {
      if (!validId(id)) throw Error("草稿编号无效");
      const [draft, attachments] = await Promise.all([
        api<Draft>(path + "/" + id),
        api<{ items: FileRecord[]; version: number }>(
          path + "/" + id + "/attachments",
        ),
      ]);
      if (attachments.version !== draft.version)
        throw Error("草稿已变化，请重新打开");
      this.setData({
        form: fromDraft(draft, attachments.items),
        count: attachments.items.length,
      });
    } catch (e) {
      this.setData({ error: message(e), blocked: true });
    } finally {
      this.setData({ busy: false });
    }
  },
  field(e: WechatMiniprogram.Input) {
    const { index, key } = e.currentTarget.dataset;
    const prefix = index === undefined ? "form." : "form.items[" + index + "].";
    this.setData({ [prefix + key]: e.detail.value });
  },
  category(e: WechatMiniprogram.PickerChange) {
    this.setData({
      ["form.items[" + e.currentTarget.dataset.index + "].category"]:
        categories[Number(e.detail.value)],
    });
  },
  noReceipt(e: WechatMiniprogram.SwitchChange) {
    this.setData({
      ["form.items[" + e.currentTarget.dataset.index + "].noReceipt"]:
        e.detail.value,
    });
  },
  add() {
    this.setData({ "form.items": [...this.data.form.items, newRow()] });
  },
  async remove(e: Tap) {
    const i = Number(e.currentTarget.dataset.index);
    if (this.data.form.items[i].files.length)
      return wx.showToast({ title: "请先删除该项票据", icon: "none" });
    if (await ask("删除费用明细", "确定删除第 " + (i + 1) + " 项费用吗？"))
      this.setData({
        "form.items": this.data.form.items.filter((_, idx) => i !== idx),
      });
  },
  keyword(e: WechatMiniprogram.Input) {
    this.setData({ search: e.detail.value });
  },
  async find(e: Tap) {
    if (this.data.busy) return;
    const page = e.currentTarget.dataset.more ? this.data.linkPage + 1 : 1;
    this.setData({ busy: true, picking: true, error: "" });
    try {
      const result = await api<{ items: Link[]; total: number }>(
        "reimbursement-link-options?page=" +
          page +
          "&keyword=" +
          encodeURIComponent(this.data.search),
      );
      const options =
        page === 1 ? result.items : [...this.data.options, ...result.items];
      this.setData({
        options,
        linkPage: page,
        more: options.length < result.total,
      });
    } catch (err) {
      this.setData({ error: message(err) });
    } finally {
      this.setData({ busy: false });
    }
  },
  close() {
    this.setData({ picking: false });
  },
  link(e: Tap) {
    const links = this.data.form.links;
    const option = this.data.options[e.currentTarget.dataset.index];
    if (!links.some((l) => l.id === option.id) && links.length < 20)
      this.setData({ "form.links": [...links, option] });
    this.close();
  },
  unlink(e: Tap) {
    this.setData({
      "form.links": this.data.form.links.filter(
        (l) => l.id !== e.currentTarget.dataset.id,
      ),
    });
  },
  async saveDraft(submit = false) {
    const form = this.data.form;
    const data = payload(form, submit);
    const draft = form.id
      ? await api<Draft>(path + "/" + form.id, "PUT", {
          ...data,
          version: form.version,
        })
      : await api<Draft>(path, "POST", data);
    // The server returns rows in saved position order. Keep the UI keys and selected receipt numbers.
    const items = form.items.map((row, i) => ({
      ...row,
      id: draft.items[i].id,
    }));
    this.setData({
      "form.id": draft.id,
      "form.version": draft.version,
      "form.items": items,
    });
    return draft;
  },
  write,
  save() {
    return this.write(async () => {
      await this.saveDraft();
      wx.showToast({ title: "草稿已保存" });
    });
  },
  submit() {
    return this.write(async () => {
      payload(this.data.form, true);
      if (
        !(await ask(
          "提交报销申请",
          "提交后由部门负责人和财务依次审批，无法直接编辑。",
        ))
      )
        return;
      const draft = await this.saveDraft(true);
      await api(path + "/" + draft.id + "/submit", "POST", {
        version: draft.version,
      });
      wx.redirectTo({ url: "/pages/detail?id=" + draft.id });
    });
  },
  attach(e: Tap) {
    return this.write(async () => {
      const i = Number(e.currentTarget.dataset.index);
      const file = await chooseFile();
      const draft = await this.saveDraft();
      const row = this.data.form.items[i];
      const result = await upload<{ version: number; attachment: FileRecord }>(
        path + "/" + draft.id + "/items/" + row.id + "/attachments",
        file,
        { version: String(draft.version), receiptNumber: row.number.trim() },
      );
      this.setData({
        "form.version": result.version,
        ["form.items[" + i + "].files"]: [...row.files, result.attachment],
        ["form.items[" + i + "].number"]: "",
        count: this.data.count + 1,
      });
    });
  },
  async recognize(e: Tap) {
    const { busy, blocked, form } = this.data;
    if (busy || blocked) return;
    const index = Number(e.currentTarget.dataset.index);
    const fileIndex = Number(e.currentTarget.dataset.file);
    const row = form.items[index];
    const file = row.files[fileIndex];
    const url = path + "/" + form.id + "/attachments/" + file.id;
    this.setData({ busy: true, reading: file.id, error: "" });
    try {
      const image = await download(url + "/content");
      const result = await api<Recognition>(url + "/ocr", "POST", {
        version: form.version,
      });
      const fields = {
        expenseDate: row.expenseDate || "",
        amount: row.amount || "",
        receiptNumber: file.receiptNumber,
        ...result.candidates,
      };
      this.setData({
        review: { index, fileIndex, image, url, result, fields },
      });
      wx.setNavigationBarTitle({ title: "核对票据" });
      wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    } catch (e) {
      wx.showModal({
        title: "暂时无法识别",
        content: message(e) + "。可返回手动填写费用。",
        showCancel: false,
      });
    } finally {
      this.setData({ busy: false, reading: "" });
    }
  },
  reviewField(e: WechatMiniprogram.Input | WechatMiniprogram.PickerChange) {
    this.setData({
      ["review.fields." + e.currentTarget.dataset.key]: e.detail.value,
      error: "",
    });
  },
  enlarge() {
    if (this.data.review) wx.previewImage({ urls: [this.data.review.image] });
  },
  closeReview() {
    this.setData({ review: null, error: "" });
    wx.setNavigationBarTitle({ title: "报销申请" });
  },
  confirmReceipt() {
    return this.write(async () => {
      const { review, form } = this.data;
      if (!review) return;
      const { index, fileIndex, fields, result, url } = review;
      if (!fields.expenseDate || !fields.amount)
        throw Error("请核对费用日期和金额");
      const { version, confirmed } = await api<ReceiptConfirmation>(
        url + "/ocr",
        "PUT",
        { version: form.version, attemptId: result.attemptId, ...fields },
      );
      const prefix = "form.items[" + index + "]";
      this.setData({
        "form.version": version,
        [prefix + ".expenseDate"]: confirmed.expenseDate,
        [prefix + ".amount"]: confirmed.amount,
        [prefix + ".files[" + fileIndex + "].receiptNumber"]:
          confirmed.receiptNumber,
      });
      this.closeReview();
      wx.showToast({ title: "已确认并填入" });
    });
  },
  removeFile(e: Tap) {
    return this.write(async () => {
      if (!(await ask("删除票据", "将立即从草稿中删除此附件，确定继续吗？")))
        return;
      const { index, id } = e.currentTarget.dataset;
      const form = this.data.form;
      const res = await api<{ version: number }>(
        path + "/" + form.id + "/attachments/" + id,
        "DELETE",
        { version: form.version },
      );
      this.setData({
        "form.version": res.version,
        ["form.items[" + index + "].files"]: form.items[index].files.filter(
          (f) => f.id !== id,
        ),
        count: this.data.count - 1,
      });
    });
  },
  preview(e: Tap) {
    const { id, pdf } = e.currentTarget.dataset;
    return preview(
      path + "/" + this.data.form.id + "/attachments/" + id + "/content",
      pdf,
    );
  },
});
