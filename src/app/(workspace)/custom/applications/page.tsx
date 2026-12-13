"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, handleSessionError } from "@/lib/api-client";
import { Notice, Pager } from "@/components/ui";

type Scope = "mine" | "todo" | "done";

type CustomAppRow = {
  id: string;
  appNo: string;
  title: string;
  status: string;
  templateName: string;
  applicantName: string;
  departmentName: string;
  currentStepName: string | null;
  currentApproverName: string | null;
  updatedAt: string;
};

const statusLabels: Record<string, string> = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  withdrawn: "已撤回",
};

export default function CustomApplicationsPage() {
  const [scope, setScope] = useState<Scope>("mine");
  const [status, setStatus] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<CustomAppRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const qs = new URLSearchParams({
      scope,
      page: String(page),
      pageSize: "15",
    });
    if (status) qs.set("status", status);
    if (keyword.trim()) qs.set("keyword", keyword.trim());
    return api<{ items: CustomAppRow[]; total: number }>(
      `/custom-applications?${qs.toString()}`,
    )
      .then((res) => {
        setError("");
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (!handleSessionError(err)) setError(errorMessage(err));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [scope, status, keyword, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="stack">
      <div className="panel stack">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div>
            <h2>自定义审批列表</h2>
            <p className="muted">
              查看我发起的自定义申请，以及待我审批或我已处理的任务。
            </p>
          </div>
          <Link href="/custom/new" className="button" prefetch={false}>
            + 发起自定义审批
          </Link>
        </div>

        <div className="actions">
          {(
            [
              ["mine", "我的申请"],
              ["todo", "我的待办"],
              ["done", "我的已办"],
            ] as [Scope, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`button ${scope === key ? "" : "secondary"} compact`}
              onClick={() => {
                if (scope === key && page === 1) return;
                setLoading(true);
                setError("");
                setScope(key);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="actions">
          <select
            value={status}
            onChange={(e) => {
              setLoading(true);
              setError("");
              setStatus(e.target.value);
              setPage(1);
            }}
            style={{
              padding: "6px 10px",
              border: "1px solid #ddd",
              borderRadius: 5,
            }}
          >
            <option value="">全部状态</option>
            <option value="draft">草稿</option>
            <option value="pending">审批中</option>
            <option value="approved">已通过</option>
            <option value="rejected">已驳回</option>
            <option value="withdrawn">已撤回</option>
          </select>
          <input
            value={keyword}
            onChange={(e) => {
              setLoading(true);
              setError("");
              setKeyword(e.target.value);
              setPage(1);
            }}
            placeholder="搜索编号、标题或模板..."
            style={{
              padding: "6px 10px",
              border: "1px solid #ddd",
              borderRadius: 5,
              minWidth: 220,
            }}
          />
          <button
            type="button"
            className="button secondary compact"
            onClick={() => {
              setLoading(true);
              setError("");
              if (page === 1) {
                void load();
              } else {
                setPage(1);
              }
            }}
          >
            查询
          </button>
        </div>
      </div>

      {error && <Notice error>{error}</Notice>}

      <div className="panel">
        {loading ? (
          <p className="muted">加载中…</p>
        ) : items.length === 0 ? (
          <p className="muted">当前筛选条件下暂无自定义审批记录。</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid #e5e5e5",
                    textAlign: "left",
                  }}
                >
                  <th style={{ padding: "8px 6px" }}>编号</th>
                  <th style={{ padding: "8px 6px" }}>标题 / 模板</th>
                  <th style={{ padding: "8px 6px" }}>申请人</th>
                  <th style={{ padding: "8px 6px" }}>状态 / 当前节点</th>
                  <th style={{ padding: "8px 6px" }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr
                    key={row.id}
                    style={{ borderBottom: "1px solid #f0f0f0" }}
                  >
                    <td style={{ padding: "10px 6px" }}>{row.appNo}</td>
                    <td style={{ padding: "10px 6px" }}>
                      <strong>{row.title}</strong>
                      <div className="hint">{row.templateName}</div>
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      {row.applicantName}
                      <div className="hint">{row.departmentName}</div>
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      <span className="badge">
                        {statusLabels[row.status] ?? row.status}
                      </span>
                      {row.currentStepName && (
                        <div className="hint">
                          {row.currentStepName}（{row.currentApproverName}）
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      <div className="actions">
                        {row.status === "draft" && scope === "mine" ? (
                          <Link
                            href={`/custom/new?draftId=${row.id}`}
                            className="button secondary compact"
                            prefetch={false}
                          >
                            继续编辑
                          </Link>
                        ) : null}
                        <Link
                          href={`/custom/applications/${row.id}`}
                          className="button secondary compact"
                          prefetch={false}
                        >
                          查看详情
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pager
          page={page}
          pageSize={15}
          total={total}
          busy={loading}
          onChange={(p) => {
            if (p === page) return;
            setLoading(true);
            setError("");
            setPage(p);
          }}
        />
      </div>
    </div>
  );
}
