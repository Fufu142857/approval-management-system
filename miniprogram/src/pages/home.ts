import type { NotificationItem } from "../../../src/lib/notifications";
import { active, api, logout, message, user } from "../api";
import { watch } from "../poll";
import { badge, openApplication, pendingTotal, time } from "../ui";

type Inbox = { items: NotificationItem[]; unreadCount: number; total: number };
Page({
  data: {
    name: "",
    pending: false,
    error: "",
    loading: true,
    tasks: 0,
    unread: 0,
    items: [] as (NotificationItem & { date: string })[],
    page: 1,
    total: 0,
  },
  stop: () => {},
  onShow() {
    this.setData({ name: user()?.fullName || "", pending: !active() });
    if (this.data.pending) return;
    this.stop = watch(async (current) => {
      const page = this.data.page;
      try {
        const [inbox, tasks] = await Promise.all([
          api<Inbox>("notifications?page=" + page + "&pageSize=10"),
          pendingTotal(),
        ]);
        if (!current()) return;
        this.setData({
          tasks,
          items: inbox.items.map((n) => ({ ...n, date: time(n.createdAt) })),
          total: inbox.total,
          unread: inbox.unreadCount,
          error: "",
          loading: false,
        });
        badge(0, inbox.unreadCount);
        badge(2, tasks);
      } catch (e) {
        if (current()) this.setData({ loading: false, error: message(e) });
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
      loading: true,
      items: [],
    });
    this.onShow();
  },
  async read(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id;
    try {
      const notice = await api<NotificationItem>("notifications/" + id);
      if (!notice.readAt)
        await api("notifications/" + id + "/read", "POST", {});
      if (
        notice.target?.type === "reimbursement" ||
        notice.target?.type === "travel" ||
        notice.target?.type === "purchase"
      )
        openApplication(notice.target.type, notice.target.id);
      else {
        wx.showModal({
          title: notice.title,
          content: notice.target
            ? "请在网页端查看这类申请的详情。"
            : "当前没有可查看的申请详情。",
          showCancel: false,
        });
        this.onShow();
      }
    } catch (error) {
      this.setData({ error: message(error) });
    }
  },
  logout,
});
