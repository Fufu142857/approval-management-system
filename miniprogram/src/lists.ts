import type {
  ReimbursementApplicationSummary as Summary,
  ReimbursementTaskSummary as Task,
  ReimbursementList as List,
} from "../../src/lib/reimbursement-lists";
import { active, api, user, logout, message } from "./api";
import { watch } from "./poll";
import { badge, openExpense, refreshBadges, statusNames } from "./ui";

export function registerList(tasks: boolean) {
  Page({
    data: {
      tasks,
      name: "",
      statusNames,
      page: 1,
      items: [] as Summary[],
      total: 0,
      error: "",
      loading: true,
    },
    stop: () => {},
    onShow() {
      this.setData({ name: user()?.fullName || "" });
      if (!active())
        return this.setData({ error: "账号待管理员确认", loading: false });
      this.stop = watch(async (current) => {
        const badges = refreshBadges(current, !tasks);
        try {
          const query = "?page=" + this.data.page + "&pageSize=10";
          const list = tasks
            ? await api<List<Task>>("reimbursement-tasks" + query).then(
                (r) => ({ ...r, items: r.items.map((t) => t.application) }),
              )
            : await api<List<Summary>>("reimbursement-applications" + query);
          if (!current()) return;
          if (tasks) badge(2, list.total);
          this.setData({
            loading: false,
            items: list.items,
            total: list.total,
            error: "",
          });
        } catch (e) {
          if (current()) this.setData({ loading: false, error: message(e) });
        } finally {
          await badges;
        }
      });
    },
    onHide() {
      this.stop();
    },
    onUnload() {
      this.stop();
    },
    change(e: WechatMiniprogram.TouchEvent) {
      this.setData({
        page: this.data.page + Number(e.currentTarget.dataset.step),
        items: [],
        loading: true,
      });
      this.onShow();
    },
    open(e: WechatMiniprogram.TouchEvent) {
      const { id, status } = e.currentTarget.dataset;
      openExpense(id, status === "draft");
    },
    logout,
  });
}
