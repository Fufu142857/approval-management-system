import type { ReimbursementDetail } from "../../../src/lib/reimbursement-display";
import { active, api, download, message, preview, user } from "../api";
import { watch } from "../poll";
import {
  ask,
  categoryNames,
  openApplication,
  statusNames,
  time,
  validId,
} from "../ui";
import type { Attachment } from "../../../src/lib/attachments";
import type { TravelDetail } from "../../../src/lib/travel-display";
import type { TravelResubmissionResult } from "../../../src/lib/travel-resubmission";

import type { PurchaseDetail } from "../../../src/lib/purchase-display";
import type { PurchaseResubmissionResult } from "../../../src/lib/purchase-resubmission";
type Detail = PurchaseDetail | ReimbursementDetail | TravelDetail;
type FileRecord = Attachment & {
  quoteId?: string;
  itemId?: string;
  receiptNumber?: string;
};

function view(detail: Detail, files: FileRecord[]) {
  const { application: app, tasks, workflow, logs } = detail;
  const actor = user()?.id;
  const current = tasks.find((t) => t.status === "pending");
  const route = workflow.routeSnapshot;
  return {
    app,
    comparison:
      "selectedNotLowest" in route && !route.singleSource
        ? route.selectedNotLowest === null
          ? "报价金额不全，无法判断最低价"
          : route.selectedNotLowest
            ? "拟选报价较高，最低报价为 ¥ " + route.lowestQuoteAmount
            : "已选最低报价"
        : "",
    files: files.map((f) => ({
      ...f,
      supplier:
        app.type === "purchase"
          ? app.quotes.find((q) => q.id === f.quoteId)?.supplierName || ""
          : "",
      line:
        app.type === "reimbursement"
          ? app.items.findIndex((row) => row.id === f.itemId) + 1
          : 0,
    })),
    applicant: route.applicant,
    submitted: time(app.submittedAt),
    steps: tasks.map((t) => {
      const log = logs.find((l) => "taskId" in l && l.taskId === t.id);
      return {
        ...t,
        approver:
          route.steps.find((s) => s.seqNo === t.seqNo)?.approver.name || "",
        opinion: log?.opinion || "",
        date: t.finishedAt ? time(t.finishedAt) : "",
      };
    }),
    withdrawal: logs.find((l) => l.action === "withdrawn")?.opinion || "",
    currentName: current?.name || "",
    decisionId:
      app.status === "pending" &&
      current?.activatedAt &&
      current.approverId === actor &&
      app.applicantId !== actor
        ? current.id
        : "",
    canCopy:
      app.type !== "reimbursement" &&
      app.applicantId === actor &&
      (app.status === "rejected" || app.status === "withdrawn"),
    canWithdraw: app.status === "pending" && app.applicantId === actor,
  };
}

Page({
  data: {
    detail: null as ReturnType<typeof view> | null,
    categoryNames,
    statusNames,
    thumbnails: {} as Record<string, string>,
    opinion: "",
    busy: false,
    error: "",
    id: "",
  },
  stop: () => {},
  shown: false,
  root: "reimbursement-applications/",
  title: "报销详情",
  onLoad({ id, type }: Record<string, string>) {
    if (type === "travel") {
      this.root = "travel-applications/";
      this.title = "差旅详情";
    } else if (type === "purchase") {
      this.root = "purchase-applications/";
      this.title = "采购详情";
    } else if (type && type !== "reimbursement") return;
    if (validId(id)) this.setData({ id });
  },
  onShow() {
    this.shown = true;
    if (!active() || !this.data.id)
      return this.setData({ error: "无法打开申请" });
    this.stop = watch(async (current) => {
      if (this.data.busy) return;
      try {
        const path = this.root + this.data.id;
        const detail = await api<Detail>(path);
        if (!current() || this.data.busy) return;
        if (detail.application.version !== this.data.detail?.app.version) {
          const files = await api<{ items: FileRecord[] }>(
            path + "/attachments",
          );
          if (!current() || this.data.busy) return;
          const model = view(detail, files.items);
          wx.setNavigationBarTitle({
            title: model.decisionId ? "待办审批" : this.title,
          });
          this.setData({ detail: model });
          for (const file of model.files
            .filter((f) => f.mimeType !== "application/pdf")
            .slice(0, 2)) {
            if (this.data.thumbnails[file.id]) continue;
            void download(path + "/attachments/" + file.id + "/content")
              .then((local) => {
                if (current())
                  this.setData({
                    thumbnails: { ...this.data.thumbnails, [file.id]: local },
                  });
              })
              .catch(() => {
                /* The file remains available for manual preview. */
              });
          }
        }
        this.setData({ error: "" });
      } catch (e) {
        if (current()) this.setData({ error: message(e), detail: null });
      }
    });
  },
  onHide() {
    this.shown = false;
    this.stop();
  },
  onUnload() {
    this.shown = false;
    this.stop();
  },
  opinion(e: WechatMiniprogram.Input) {
    this.setData({ opinion: e.detail.value });
  },
  preview(e: WechatMiniprogram.TouchEvent) {
    const { id, pdf } = e.currentTarget.dataset;
    return preview(
      this.root + this.data.id + "/attachments/" + id + "/content",
      pdf,
    );
  },
  async copy() {
    const { detail, busy } = this.data;
    if (!detail?.canCopy || busy) return;
    this.setData({ busy: true });
    try {
      if (
        !(await ask(
          "复制重提",
          "复制申请到新草稿，附件需重新上传。已有后续申请时将直接打开。",
        ))
      )
        return;
      const { successor } = await api<
        TravelResubmissionResult | PurchaseResubmissionResult
      >(this.root + detail.app.id + "/resubmission", "POST", {
        version: detail.app.version,
      });
      openApplication(
        detail.app.type,
        successor.id,
        successor.status === "draft",
      );
    } catch (e) {
      wx.showModal({
        title: "请核对后续申请",
        content: message(e),
        showCancel: false,
      });
    } finally {
      this.setData({ busy: false });
    }
  },
  async act(e: WechatMiniprogram.TouchEvent) {
    const { detail, busy } = this.data;
    const action = e.currentTarget.dataset.action as
      "approve" | "reject" | "withdraw";
    const withdraw = action === "withdraw";
    if (busy || !detail || !(withdraw ? detail.canWithdraw : detail.decisionId))
      return;
    const opinion = this.data.opinion.trim();
    if (action === "reject" && !opinion)
      return wx.showToast({ title: "驳回必须填写理由", icon: "none" });
    this.setData({ busy: true });
    const title = {
      approve: "审批通过",
      reject: "驳回申请",
      withdraw: "撤回申请",
    }[action];
    try {
      if (
        !(await ask(
          title,
          "请确认" +
            title +
            (detail.app.type === "travel"
              ? "。差旅预算 ¥ " + detail.app.budget
              : detail.app.type === "purchase"
                ? "。预计采购 ¥ " + detail.app.totalAmount
                : "。报销合计 ¥ " + detail.app.totalAmount),
        ))
      )
        return;
      const path =
        this.root +
        detail.app.id +
        (withdraw ? "/withdraw" : "/tasks/" + detail.decisionId + "/decision");
      const updated = await api<Detail>(path, "POST", {
        version: detail.app.version,
        opinion,
        ...(withdraw ? {} : { decision: action }),
      });
      this.setData({ detail: view(updated, detail.files), opinion: "" });
      wx.setNavigationBarTitle({ title: this.title });
      wx.showToast({ title: "操作成功" });
    } catch (error) {
      this.setData({ detail: null });
      wx.showModal({
        title: "请核对最新审批进度",
        content: message(error),
        showCancel: false,
      });
    } finally {
      this.setData({ busy: false });
      if (this.shown && !this.data.detail) this.onShow();
    }
  },
});
