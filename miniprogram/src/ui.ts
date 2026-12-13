import { api } from "./api";

export const businesses = ["reimbursement", "travel", "purchase"] as const;
export type Business = (typeof businesses)[number];
export async function pendingTotal() {
  const counts = await Promise.all(
    businesses.map((kind) =>
      api<{ total: number }>(kind + "-tasks?pageSize=1"),
    ),
  );
  return counts.reduce((sum, row) => sum + row.total, 0);
}

// Refresh badges on tabs that don't already fetch the corresponding lists.
export async function refreshBadges(
  current: () => boolean,
  includeTasks = true,
) {
  const results = await Promise.allSettled([
    api<{ unreadCount: number }>("notifications/unread-count"),
    includeTasks ? pendingTotal() : undefined,
  ]);
  if (!current()) return;
  const [notifications, tasks] = results;
  if (notifications.status === "fulfilled")
    badge(0, notifications.value.unreadCount);
  if (tasks.status === "fulfilled" && tasks.value !== undefined)
    badge(2, tasks.value);
}
export const statusNames = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  withdrawn: "已撤回",
  blocked: "待审批",
  cancelled: "已取消",
};
export const categoryNames = {
  transport: "交通费",
  lodging: "住宿费",
  meals: "餐饮费",
  office: "办公费",
  other: "其他",
};
export function time(iso: string) {
  return new Date(Date.parse(iso) + 8 * 3600000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}
export function ask(title: string, content: string) {
  return new Promise<boolean>((resolve) =>
    wx.showModal({
      title,
      content,
      confirmColor: "#222222",
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  );
}
export function badge(index: number, count: number) {
  if (count)
    wx.setTabBarBadge({ index, text: count > 99 ? "99+" : String(count) });
  else wx.removeTabBarBadge({ index });
}
export function openApplication(type: Business, id: string, draft = false) {
  const editor = type === "reimbursement" ? "expense" : type;
  const page = draft ? editor : "detail";
  wx.navigateTo({
    url:
      "/pages/" +
      page +
      "?id=" +
      encodeURIComponent(id) +
      (type === "reimbursement" ? "" : "&type=" + type),
  });
}
export function validId(id: string | undefined): id is string {
  return !!id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
}
