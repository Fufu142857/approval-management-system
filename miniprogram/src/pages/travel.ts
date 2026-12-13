import type { TravelDraft } from "../../../src/lib/travel";
import type { TravelAttachmentList } from "../../../src/lib/travel-display";
import type { Attachment } from "../../../src/lib/attachments";
import { active, api, message, preview, upload } from "../api";
import { chooseFile, write } from "../draft";
import { ask, validId } from "../ui";
import { duration, travelFields, travelPayload } from "../travel";

type Tap = WechatMiniprogram.TouchEvent;
const drafts = "travel-drafts";
function attachments(id: string) {
  return "travel-applications/" + id + "/attachments";
}
Page({
  data: {
    form: travelFields(),
    id: "",
    version: 0,
    files: [] as Attachment[],
    step: 1,
    days: null as number | null,
    source: "",
    dateError: "",
    busy: false,
    blocked: false,
    error: "",
  },
  write,
  async onLoad({ id }: Record<string, string>) {
    if (!active() || !id) return;
    this.setData({ busy: true });
    try {
      if (!validId(id)) throw Error("草稿编号无效");
      const [draft, files] = await Promise.all([
        api<TravelDraft>(drafts + "/" + id),
        api<TravelAttachmentList>(attachments(id)),
      ]);
      if (files.version !== draft.version || files.status !== "draft")
        throw Error("草稿已变更，请重新打开");
      this.setData({
        id,
        version: draft.version,
        form: travelFields(draft),
        files: files.items,
        days: draft.durationDays,
        source: draft.resubmissionOf || "",
      });
    } catch (e) {
      this.setData({ error: message(e), blocked: true });
    } finally {
      this.setData({ busy: false });
    }
  },
  field(e: WechatMiniprogram.Input) {
    this.setData({
      ["form." + e.currentTarget.dataset.key]: e.detail.value,
      error: "",
    });
  },
  date(e: WechatMiniprogram.PickerChange) {
    const form = {
      ...this.data.form,
      [e.currentTarget.dataset.key]: e.detail.value,
    };
    try {
      this.setData({ form, days: duration(form), dateError: "", error: "" });
    } catch (err) {
      this.setData({ form, days: null, dateError: message(err), error: "" });
    }
  },
  step(e: Tap) {
    const step = Number(e.currentTarget.dataset.step);
    if (step === 2 && this.data.dateError)
      return wx.showToast({ title: this.data.dateError, icon: "none" });
    this.setData({ step, error: "" });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  async persist() {
    const { id, version, form } = this.data;
    const fields = travelPayload(form, false);
    const draft = id
      ? await api<TravelDraft>(drafts + "/" + id, "PUT", { ...fields, version })
      : await api<TravelDraft>(drafts, "POST", fields);
    this.setData({
      id: draft.id,
      version: draft.version,
      form: travelFields(draft),
      days: draft.durationDays,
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
        !(await ask("删除差旅草稿", "草稿和所有附件将一并删除，确定继续吗？"))
      )
        return;
      await api(drafts + "/" + this.data.id, "DELETE", {
        version: this.data.version,
      });
      this.setData({ blocked: true });
      wx.switchTab({ url: "/pages/mine" });
    });
  },
  removeFile(e: Tap) {
    return this.write(async () => {
      const { id } = e.currentTarget.dataset;
      if (!(await ask("删除附件", "确定从草稿中删除这个附件吗？"))) return;
      const result = await api<{ version: number }>(
        attachments(this.data.id) + "/" + id,
        "DELETE",
        { version: this.data.version },
      );
      this.setData({
        files: this.data.files.filter((f) => f.id !== id),
        version: result.version,
      });
    });
  },
  attach() {
    return this.write(async () => {
      const file = await chooseFile();
      const draft = await this.persist();
      const result = await upload<{ version: number; attachment: Attachment }>(
        attachments(draft.id),
        file,
        { version: String(draft.version) },
      );
      this.setData({
        files: [...this.data.files, result.attachment],
        version: result.version,
      });
    });
  },
  preview(e: Tap) {
    const { id, pdf } = e.currentTarget.dataset;
    return preview(attachments(this.data.id) + "/" + id + "/content", pdf);
  },
  submit() {
    return this.write(async () => {
      const fields = travelPayload(this.data.form, true);
      if (
        !(await ask(
          "提交差旅申请",
          fields.departure +
            " → " +
            fields.destination +
            "，共 " +
            this.data.days +
            " 天，预算 ¥ " +
            fields.budget +
            "。提交后由部门负责人和财务依次审批。",
        ))
      )
        return;
      const draft = await this.persist();
      await api(drafts + "/" + draft.id + "/submit", "POST", {
        version: draft.version,
      });
      this.setData({ blocked: true });
      wx.redirectTo({ url: "/pages/detail?type=travel&id=" + draft.id });
    });
  },
});
