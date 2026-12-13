import type {
  ReimbursementApplicationSummary,
  ReimbursementTaskSummary,
  ReimbursementList as List,
} from "../../src/lib/reimbursement-lists";
import { active, api, user, logout, message } from "./api";
import { watch } from "./poll";
import {
  badge,
  openApplication,
  refreshBadges,
  statusNames,
  type Business,
} from "./ui";
import type {
  TravelApplicationSummary,
  TravelTaskSummary,
} from "../../src/lib/travel-lists";
type Summary = ReimbursementApplicationSummary | TravelApplicationSummary;
type Task = ReimbursementTaskSummary | TravelTaskSummary;

export function registerList(tasks: boolean) {
  Page({
    data: {
      tasks,
      name: "",
      kind: "reimbursement" as Business,
      counts: { reimbursement: 0, travel: 0 },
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
          const { kind } = this.data;
          const other = kind === "travel" ? "reimbursement" : "travel";
          const suffix = tasks ? "-tasks" : "-applications";
          const [list, otherCount] = await Promise.all([
            tasks
              ? api<List<Task>>(kind + suffix + query).then((r) => ({
                  ...r,
                  items: r.items.map((t) => t.application),
                }))
              : api<List<Summary>>(kind + suffix + query),
            api<{ total: number }>(other + suffix + "?pageSize=1"),
          ]);
          if (!current()) return;
          if (tasks) badge(2, list.total + otherCount.total);
          this.setData({
            loading: false,
            items: list.items,
            total: list.total,
            counts:
              kind === "travel"
                ? { travel: list.total, reimbursement: otherCount.total }
                : { travel: otherCount.total, reimbursement: list.total },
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
    select(e: WechatMiniprogram.TouchEvent) {
      const kind: unknown = e.currentTarget.dataset.kind;
      if (
        kind === this.data.kind ||
        !(kind === "travel" || kind === "reimbursement")
      )
        return;
      this.setData({
        kind,
        page: 1,
        items: [],
        total: this.data.counts[kind],
        loading: true,
        error: "",
      });
      this.onShow();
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
      openApplication(this.data.kind, id, status === "draft");
    },
    logout,
  });
}
