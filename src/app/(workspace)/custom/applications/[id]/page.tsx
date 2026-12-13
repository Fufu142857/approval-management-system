"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, handleSessionError } from "@/lib/api-client";
import { Field, Notice } from "@/components/ui";

type DetailData = {
  id: string;
  appNo: string;
  title: string;
  status: "draft" | "pending" | "approved" | "rejected" | "withdrawn";
  version: number;
  applicantName: string;
  departmentName: string;
  templateName: string;
  templateVersion: number;
  fieldsSchema: { field_key: string; label: string; field_type: string }[];
  fieldValues: Record<string, string | number | boolean | null>;
  resubmittedFromId: string | null;
  routeSnapshot: {
    steps?: {
      stepId: string;
      seqNo: number;
      stepName: string;
      approverName: string;
    }[];
  };
  currentSeqNo: string | null;
  logs: {
    id: string;
    action: string;
    status: string;
    actorName: string;
    approverName: string;
    opinion: string;
    handledAt: string;
  }[];
  attachments: {
    id: string;
    fieldKey: string;
    originalFilename: string;
    sizeBytes: number;
  }[];
  permissions: {
    canEdit: boolean;
    canSubmit: boolean;
    canApprove: boolean;
    canWithdraw: boolean;
    canResubmit: boolean;
  };
};

const statusText: Record<string, string> = {
  draft: "草稿",
  pending: "审批中",
  approved: "已通过",
  rejected: "已驳回",
  withdrawn: "已撤回",
};

const actionText: Record<string, string> = {
  submit: "提交 / 待办",
  approve: "同意",
  reject: "驳回",
  withdraw: "撤回",
};

export default function CustomApplicationDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;

  const [detail, setDetail] = useState<DetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [opinion, setOpinion] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    return api<DetailData>(`/custom-applications/${id}`)
      .then((res) => {
        setError("");
        setDetail(res);
      })
      .catch((err) => {
        if (!handleSessionError(err)) setError(errorMessage(err));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(
    action: "submit" | "approve" | "reject" | "withdraw" | "resubmit",
  ) {
    if (!detail) return;
    if (action === "reject" && !opinion.trim()) {
      setError("驳回必须填写审批理由");
      return;
    }
    if (
      action === "withdraw" &&
      !window.confirm("确认撤回该申请吗？未完成待办将立即失效。")
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ id: string }>(
        `/custom-applications/${detail.id}`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            version: detail.version,
            opinion: opinion.trim(),
          }),
        },
      );
      if (action === "resubmit") {
        router.push(`/custom/new?draftId=${res.id}`);
        return;
      }
      setOpinion("");
      setNotice("操作已完成。");
      setLoading(true);
      await load();
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDraft() {
    if (!detail) return;
    if (!window.confirm("确认删除该草稿吗？此操作不可恢复。")) return;
    setBusy(true);
    setError("");
    try {
      await api(`/custom-applications/${detail.id}?version=${detail.version}`, {
        method: "DELETE",
      });
      router.push("/custom/applications");
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="panel">正在加载申请详情…</div>;
  if (!detail) return <Notice error>{error || "无法加载申请详情"}</Notice>;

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
            <h2>
              {detail.title} <span className="muted">({detail.appNo})</span>
            </h2>
            <p className="muted">
              模板：{detail.templateName} (v{detail.templateVersion}) · 申请人：
              {detail.applicantName}（{detail.departmentName}） · 状态：
              {statusText[detail.status]}
            </p>
          </div>
          <Link
            href="/custom/applications"
            className="button secondary compact"
            prefetch={false}
          >
            返回列表
          </Link>
        </div>

        {detail.resubmittedFromId && (
          <p className="hint">
            复制重提来源：
            <Link
              href={`/custom/applications/${detail.resubmittedFromId}`}
              prefetch={false}
            >
              查看原申请
            </Link>
          </p>
        )}

        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}

        {/* Frozen form fields */}
        <div className="detail-list">
          {detail.fieldsSchema.map((f) => {
            if (f.field_type === "attachment") {
              const atts = detail.attachments.filter(
                (a) => a.fieldKey === f.field_key,
              );
              return (
                <div key={f.field_key}>
                  <strong>{f.label}</strong>
                  <div>
                    {atts.length === 0 ? (
                      <span className="muted">无附件</span>
                    ) : (
                      atts.map((a) => (
                        <div key={a.id} style={{ marginTop: 4 }}>
                          <a
                            href={`/api/custom-applications/${detail.id}/attachments/${a.id}?disposition=inline`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {a.originalFilename}
                          </a>{" "}
                          (
                          <a
                            href={`/api/custom-applications/${detail.id}/attachments/${a.id}?disposition=attachment`}
                          >
                            下载
                          </a>
                          )
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            }
            const val = detail.fieldValues[f.field_key];
            return (
              <div key={f.field_key}>
                <strong>{f.label}</strong>
                <div>
                  {val === null || val === undefined || val === ""
                    ? "—"
                    : String(val)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Route snapshot */}
      {detail.routeSnapshot.steps && detail.routeSnapshot.steps.length > 0 && (
        <div className="panel stack">
          <h2>审批路径快照</h2>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            {detail.routeSnapshot.steps.map((s) => (
              <li key={s.stepId} style={{ marginBottom: 6 }}>
                <strong>{s.stepName}</strong> — 审批人：{s.approverName}
                {detail.currentSeqNo === s.stepId &&
                detail.status === "pending" ? (
                  <span
                    className="badge badge-pending"
                    style={{ marginLeft: 8 }}
                  >
                    当前节点
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Action panel */}
      {(detail.permissions.canEdit ||
        detail.permissions.canApprove ||
        detail.permissions.canWithdraw ||
        detail.permissions.canResubmit) && (
        <div className="panel stack">
          <h2>操作</h2>
          {detail.permissions.canApprove && (
            <Field label="审批意见（驳回必填）" name="opinion">
              <textarea
                id="opinion"
                rows={3}
                value={opinion}
                onChange={(e) => setOpinion(e.target.value)}
                placeholder="请输入审批意见或驳回理由"
              />
            </Field>
          )}
          <div className="actions">
            {detail.permissions.canEdit && (
              <>
                <Link
                  href={`/custom/new?draftId=${detail.id}`}
                  className="button secondary"
                  prefetch={false}
                >
                  编辑草稿
                </Link>
                <button
                  type="button"
                  className="button"
                  onClick={() => runAction("submit")}
                  disabled={busy}
                >
                  提交审批
                </button>
                <button
                  type="button"
                  className="button danger"
                  onClick={handleDeleteDraft}
                  disabled={busy}
                >
                  删除草稿
                </button>
              </>
            )}
            {detail.permissions.canApprove && (
              <>
                <button
                  type="button"
                  className="button"
                  onClick={() => runAction("approve")}
                  disabled={busy}
                >
                  同意通过
                </button>
                <button
                  type="button"
                  className="button danger"
                  onClick={() => runAction("reject")}
                  disabled={busy}
                >
                  驳回
                </button>
              </>
            )}
            {detail.permissions.canWithdraw && (
              <button
                type="button"
                className="button secondary"
                onClick={() => runAction("withdraw")}
                disabled={busy}
              >
                撤回申请
              </button>
            )}
            {detail.permissions.canResubmit && (
              <button
                type="button"
                className="button"
                onClick={() => runAction("resubmit")}
                disabled={busy}
              >
                复制重提
              </button>
            )}
          </div>
        </div>
      )}

      {/* Approval Logs */}
      <div className="panel stack">
        <h2>审批日志</h2>
        {detail.logs.length === 0 ? (
          <p className="muted">暂无流转日志。</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {detail.logs.map((l) => (
              <li key={l.id} style={{ marginBottom: 8 }}>
                <strong>{actionText[l.action] ?? l.action}</strong>（状态：
                {l.status}） · 操作人：
                {l.actorName} · 节点审批人：{l.approverName} ·{" "}
                {new Date(l.handledAt).toLocaleString()}
                {l.opinion ? (
                  <div className="hint">意见：{l.opinion}</div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
