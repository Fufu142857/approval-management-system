import type { ReimbursementDetail as Detail } from "../../../src/lib/reimbursement-display";
import { active, api, download, message, preview, user } from "../api";
import { watch } from "../poll";
import { ask, categoryNames, statusNames, time, validId } from "../ui";
import type { FileRecord } from "../expense";

function view(detail: Detail, files: FileRecord[]) {
  const { application: app, tasks, workflow, logs } = detail;
  const actor = user()?.id;
  const current = tasks.find((t) => t.status === "pending");
  const route = workflow.routeSnapshot;
  return {
    app,
    files: files.map((f) => ({
      ...f,
      line: app.items.findIndex((row) => row.id === f.itemId) + 1,
    })),
    applicant: route.applicant,
    submitted: time(app.submittedAt),
    steps: tasks.map((t) => {
      const log = logs.find((l) => l.taskId === t.id);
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
    canWithdraw: app.status === "pending" && app.applicantId === actor,
  };
}
const root = "reimbursement-applications/";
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
  onLoad({ id }: Record<string, string>) {
    if (validId(id)) this.setData({ id });
  },
  onShow() {
    this.shown = true;
    if (!active() || !this.data.id)
      return this.setData({ error: "无法打开申请" });
    this.stop = watch(async (current) => {
      if (this.data.busy) return;
      try {
        const path = root + this.data.id;
        const detail = await api<Detail>(path);
        if (!current() || this.data.busy) return;
        if (detail.application.version !== this.data.detail?.app.version) {
          const files = await api<{ items: FileRecord[] }>(
            path + "/attachments",
          );
          if (!current() || this.data.busy) return;
          const model = view(detail, files.items);
          wx.setNavigationBarTitle({
            title: model.decisionId ? "待办审批" : "报销详情",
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
      root + this.data.id + "/attachments/" + id + "/content",
      pdf,
    );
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
          "请确认" + title + "。报销合计 ¥ " + detail.app.totalAmount,
        ))
      )
        return;
      const path =
        root +
        detail.app.id +
        (withdraw ? "/withdraw" : "/tasks/" + detail.decisionId + "/decision");
      const updated = await api<Detail>(path, "POST", {
        version: detail.app.version,
        opinion,
        ...(withdraw ? {} : { decision: action }),
      });
      this.setData({ detail: view(updated, detail.files), opinion: "" });
      wx.setNavigationBarTitle({ title: "报销详情" });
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
