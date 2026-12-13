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
  businesses,
  type Business,
} from "./ui";
import type {
  TravelApplicationSummary,
  TravelTaskSummary,
} from "../../src/lib/travel-lists";
import type {
  PurchaseApplicationSummary,
  PurchaseTaskSummary,
} from "../../src/lib/purchase-lists";
type Summary =
  | PurchaseApplicationSummary
  | ReimbursementApplicationSummary
  | TravelApplicationSummary;
type Task = PurchaseTaskSummary | ReimbursementTaskSummary | TravelTaskSummary;

export function registerList(tasks: boolean) {
  Page({
    data: {
      tasks,
      name: "",
      kind: "reimbursement" as Business,
      counts: { reimbursement: 0, travel: 0, purchase: 0 },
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
          const others = businesses.filter((b) => b !== kind);
          const suffix = tasks ? "-tasks" : "-applications";
          const [list, ...otherCounts] = await Promise.all([
            tasks
              ? api<List<Task>>(kind + suffix + query).then((r) => ({
                  ...r,
                  items: r.items.map((t) => t.application),
                }))
              : api<List<Summary>>(kind + suffix + query),
            ...others.map((other) =>
              api<{ total: number }>(other + suffix + "?pageSize=1"),
            ),
          ]);
          if (!current()) return;
          const counts = { ...this.data.counts, [kind]: list.total };
          others.forEach((other, i) => {
            counts[other] = otherCounts[i].total;
          });
          if (tasks)
            badge(2, counts.reimbursement + counts.travel + counts.purchase);
          this.setData({
            loading: false,
            items: list.items,
            total: list.total,
            counts,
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
        !(kind === "travel" || kind === "reimbursement" || kind === "purchase")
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
