"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, handleSessionError } from "@/lib/api-client";
import { Field, Notice, Pager } from "@/components/ui";

type FieldType =
  "text" | "textarea" | "number" | "date" | "select" | "attachment";
type ApproverRule =
  "dept_head" | "specific_user" | "finance_approver" | "company_head";

type TemplateField = {
  field_key: string;
  label: string;
  field_type: FieldType;
  required: boolean;
  options?: string[];
  default_value?: string;
  validation?: {
    min?: number;
    max?: number;
    maxLength?: number;
  };
};

type TemplateStep = {
  seq_no: number;
  name: string;
  approver_rule: ApproverRule;
  approver_user_id?: string | null;
  condition?: string;
};

type TemplateItem = {
  id: string;
  name: string;
  description: string;
  applicableDepartmentIds: string[];
  enabled: boolean;
  currentVersion: number;
  updatedAt: string;
  latestVersion: {
    id: string;
    version: number;
    fieldsSchema: TemplateField[];
    stepsSchema: TemplateStep[];
  } | null;
};

type EditorOptions = {
  departments: { id: string; name: string }[];
  users: { id: string; fullName: string; username: string }[];
};

const fieldTypeLabels: Record<FieldType, string> = {
  text: "单行文本",
  textarea: "多行文本",
  number: "数字",
  date: "日期",
  select: "下拉单选",
  attachment: "附件上传",
};

const ruleLabels: Record<ApproverRule, string> = {
  dept_head: "本部门负责人",
  specific_user: "指定人员",
  finance_approver: "财务审批人",
  company_head: "企业负责人",
};

function defaultField(idx: number): TemplateField {
  return {
    field_key: `field_${idx}`,
    label: "",
    field_type: "text",
    required: true,
    options: [],
  };
}

function defaultStep(seq: number): TemplateStep {
  return {
    seq_no: seq,
    name: `节点 ${seq}`,
    approver_rule: "dept_head",
    approver_user_id: null,
  };
}

export default function AdminTemplatesPage() {
  const [items, setItems] = useState<TemplateItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [options, setOptions] = useState<EditorOptions>({
    departments: [],
    users: [],
  });

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [deptIds, setDeptIds] = useState<string[]>([]);
  const [fields, setFields] = useState<TemplateField[]>([defaultField(1)]);
  const [steps, setSteps] = useState<TemplateStep[]>([defaultStep(1)]);
  const [reason, setReason] = useState("");

  const loadList = useCallback(
    async (targetPage = page, kw = keyword) => {
      const qs = new URLSearchParams({
        mode: "admin",
        page: String(targetPage),
        pageSize: "10",
      });
      if (kw.trim()) qs.set("keyword", kw.trim());
      return api<{ items: TemplateItem[]; total: number }>(
        `/custom-templates?${qs.toString()}`,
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
    },
    [page, keyword],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    api<EditorOptions>("/custom-templates?options=1")
      .then(setOptions)
      .catch((err) => {
        if (!handleSessionError(err)) setError(errorMessage(err));
      });
  }, []);

  function openCreate() {
    setEditingId(null);
    setName("");
    setDescription("");
    setDeptIds([]);
    setFields([defaultField(1)]);
    setSteps([defaultStep(1)]);
    setReason("");
    setError("");
    setNotice("");
    setShowEditor(true);
  }

  function openEdit(tpl: TemplateItem) {
    setEditingId(tpl.id);
    setName(tpl.name);
    setDescription(tpl.description);
    setDeptIds(tpl.applicableDepartmentIds);
    setFields(
      tpl.latestVersion?.fieldsSchema.length
        ? tpl.latestVersion.fieldsSchema.map((f) => ({ ...f }))
        : [defaultField(1)],
    );
    setSteps(
      tpl.latestVersion?.stepsSchema.length
        ? tpl.latestVersion.stepsSchema.map((s) => ({ ...s }))
        : [defaultStep(1)],
    );
    setReason("");
    setError("");
    setNotice("");
    setShowEditor(true);
  }

  async function saveTemplate(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const normalizedFields = fields.map((f) => ({
        field_key: f.field_key.trim(),
        label: f.label.trim(),
        field_type: f.field_type,
        required: f.required,
        ...(f.validation ? { validation: f.validation } : {}),
        ...(f.field_type === "select"
          ? { options: (f.options ?? []).filter(Boolean) }
          : {}),
        ...(f.default_value ? { default_value: f.default_value } : {}),
      }));
      const normalizedSteps = steps.map((s, idx) => ({
        seq_no: idx + 1,
        name: s.name.trim(),
        approver_rule: s.approver_rule,
        approver_user_id:
          s.approver_rule === "specific_user"
            ? s.approver_user_id || null
            : null,
      }));

      if (editingId) {
        const res = await api<{ version: number }>(
          `/custom-templates/${editingId}`,
          {
            method: "PUT",
            body: JSON.stringify({
              name: name.trim(),
              description: description.trim(),
              applicableDepartmentIds: deptIds,
              fieldsSchema: normalizedFields,
              stepsSchema: normalizedSteps,
              reason: reason.trim() || undefined,
            }),
          },
        );
        setNotice(`模板已发布新版本 v${res.version}，历史申请保持原版本不变。`);
      } else {
        await api("/custom-templates", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim(),
            applicableDepartmentIds: deptIds,
            fieldsSchema: normalizedFields,
            stepsSchema: normalizedSteps,
          }),
        });
        setNotice("新审批模板已创建并发布 v1。");
      }
      setShowEditor(false);
      setLoading(true);
      await loadList(1, keyword);
      setPage(1);
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(tpl: TemplateItem) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/custom-templates/${tpl.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !tpl.enabled }),
      });
      setNotice(`模板「${tpl.name}」已${tpl.enabled ? "停用" : "启用"}。`);
      setLoading(true);
      await loadList(page, keyword);
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="panel">
        <div
          className="page-heading"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div>
            <h2>自定义审批模板</h2>
            <p className="muted">
              配置动态字段、顺序审批节点与适用部门；更新时自动生成新版本以隔离历史申请。
            </p>
          </div>
          <button
            type="button"
            className="button"
            onClick={openCreate}
            disabled={busy}
          >
            + 新建模板
          </button>
        </div>

        <div className="actions" style={{ marginTop: 14 }}>
          <input
            value={keyword}
            onChange={(e) => {
              setLoading(true);
              setError("");
              setKeyword(e.target.value);
              setPage(1);
            }}
            placeholder="搜索模板名称或说明..."
            style={{
              padding: "7px 10px",
              border: "1px solid #ddd",
              borderRadius: 5,
              minWidth: 240,
            }}
          />
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setLoading(true);
              setError("");
              if (page === 1) {
                void loadList(1, keyword);
              } else {
                setPage(1);
              }
            }}
          >
            搜索
          </button>
        </div>
      </div>

      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}

      {showEditor && (
        <form className="panel stack" onSubmit={saveTemplate}>
          <h2>
            {editingId ? "编辑模板（保存将发布新版本）" : "新建自定义审批模板"}
          </h2>

          <Field label="模板名称" name="tpl-name">
            <input
              id="tpl-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：用印申请 / 办公用品申领"
            />
          </Field>

          <Field label="模板说明" name="tpl-desc">
            <input
              id="tpl-desc"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简要说明适用场景"
            />
          </Field>

          <Field label="适用部门（不勾选表示全公司可用）" name="tpl-depts">
            <div className="actions">
              {options.departments.map((d) => {
                const checked = deptIds.includes(d.id);
                return (
                  <label
                    key={d.id}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setDeptIds((prev) =>
                          checked
                            ? prev.filter((x) => x !== d.id)
                            : [...prev, d.id],
                        )
                      }
                    />
                    {d.name}
                  </label>
                );
              })}
            </div>
          </Field>

          {/* Dynamic Fields Builder */}
          <div className="stack" style={{ gap: 10 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <strong>动态表单字段（{fields.length}）</strong>
              <button
                type="button"
                className="button secondary compact"
                onClick={() =>
                  setFields((prev) => [...prev, defaultField(prev.length + 1)])
                }
              >
                + 添加字段
              </button>
            </div>
            {fields.map((f, idx) => (
              <div
                key={idx}
                style={{
                  border: "1px solid #e5e5e5",
                  borderRadius: 6,
                  padding: 12,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 10,
                }}
              >
                <input
                  required
                  value={f.field_key}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, field_key: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="字段标识(英文)"
                />
                <input
                  required
                  value={f.label}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, label: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="字段名称"
                />
                <select
                  value={f.field_type}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? {
                              ...item,
                              field_type: e.target.value as FieldType,
                              validation: undefined,
                            }
                          : item,
                      ),
                    )
                  }
                >
                  {(Object.keys(fieldTypeLabels) as FieldType[]).map((t) => (
                    <option key={t} value={t}>
                      {fieldTypeLabels[t]}
                    </option>
                  ))}
                </select>
                {f.field_type === "select" && (
                  <input
                    value={(f.options ?? []).join(",")}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                options: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              }
                            : item,
                        ),
                      )
                    }
                    placeholder="选项，英文逗号分隔"
                  />
                )}
                {(f.field_type === "number"
                  ? (["min", "max"] as const)
                  : f.field_type === "text" || f.field_type === "textarea"
                    ? (["maxLength"] as const)
                    : []
                ).map((rule) => (
                  <label key={rule}>
                    {
                      { min: "最小值", max: "最大值", maxLength: "最大长度" }[
                        rule
                      ]
                    }
                    <input
                      type="number"
                      step={rule === "maxLength" ? 1 : "any"}
                      min={rule === "maxLength" ? 1 : undefined}
                      max={rule === "maxLength" ? 2000 : undefined}
                      value={f.validation?.[rule] ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setFields((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  validation: {
                                    ...item.validation,
                                    [rule]:
                                      raw === "" ? undefined : Number(raw),
                                  },
                                }
                              : item,
                          ),
                        );
                      }}
                    />
                  </label>
                ))}

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, required: e.target.checked }
                            : item,
                        ),
                      )
                    }
                  />
                  必填
                </label>
                {fields.length > 1 && (
                  <button
                    type="button"
                    className="button secondary compact"
                    onClick={() =>
                      setFields((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    删除
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Approval Steps Builder */}
          <div className="stack" style={{ gap: 10 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <strong>顺序审批节点（{steps.length}）</strong>
              <button
                type="button"
                className="button secondary compact"
                onClick={() =>
                  setSteps((prev) => [...prev, defaultStep(prev.length + 1)])
                }
              >
                + 添加节点
              </button>
            </div>
            {steps.map((s, idx) => (
              <div
                key={idx}
                style={{
                  border: "1px solid #e5e5e5",
                  borderRadius: 6,
                  padding: 12,
                  display: "grid",
                  gridTemplateColumns:
                    "auto repeat(auto-fit, minmax(160px, 1fr))",
                  gap: 10,
                  alignItems: "center",
                }}
              >
                <span>第 {idx + 1} 步</span>
                <input
                  required
                  value={s.name}
                  onChange={(e) =>
                    setSteps((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, name: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="节点名称"
                />
                <select
                  value={s.approver_rule}
                  onChange={(e) =>
                    setSteps((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? {
                              ...item,
                              approver_rule: e.target.value as ApproverRule,
                            }
                          : item,
                      ),
                    )
                  }
                >
                  {(Object.keys(ruleLabels) as ApproverRule[]).map((r) => (
                    <option key={r} value={r}>
                      {ruleLabels[r]}
                    </option>
                  ))}
                </select>
                {s.approver_rule === "specific_user" && (
                  <select
                    required
                    value={s.approver_user_id ?? ""}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                approver_user_id: e.target.value || null,
                              }
                            : item,
                        ),
                      )
                    }
                  >
                    <option value="">选择指定审批人</option>
                    {options.users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.username})
                      </option>
                    ))}
                  </select>
                )}
                {steps.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={idx === 0 || busy}
                      onClick={() => {
                        setSteps((prev) => {
                          if (idx === 0) return prev;
                          const next = [...prev];
                          [next[idx - 1], next[idx]] = [
                            next[idx],
                            next[idx - 1],
                          ];
                          return next;
                        });
                      }}
                    >
                      上移
                    </button>
                    <button
                      type="button"
                      className="button secondary compact"
                      onClick={() =>
                        setSteps((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      删除
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>

          {editingId && (
            <Field label="变更原因（可选）" name="tpl-reason">
              <input
                id="tpl-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="记录本次修改原因，写入审计日志"
              />
            </Field>
          )}

          <div className="actions">
            <button type="submit" className="button" disabled={busy}>
              {busy ? "提交中…" : editingId ? "发布新版本" : "创建并发布"}
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setShowEditor(false)}
              disabled={busy}
            >
              取消
            </button>
          </div>
        </form>
      )}

      <div className="panel">
        {loading ? (
          <p className="muted">正在加载模板列表…</p>
        ) : items.length === 0 ? (
          <p className="muted">暂无自定义审批模板。</p>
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
                  <th style={{ padding: "8px 6px" }}>模板名称</th>
                  <th style={{ padding: "8px 6px" }}>版本</th>
                  <th style={{ padding: "8px 6px" }}>字段 / 节点</th>
                  <th style={{ padding: "8px 6px" }}>状态</th>
                  <th style={{ padding: "8px 6px" }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((tpl) => (
                  <tr
                    key={tpl.id}
                    style={{ borderBottom: "1px solid #f0f0f0" }}
                  >
                    <td style={{ padding: "10px 6px" }}>
                      <strong>{tpl.name}</strong>
                      {tpl.description && (
                        <div className="hint">{tpl.description}</div>
                      )}
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      v{tpl.currentVersion}
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      {tpl.latestVersion?.fieldsSchema.length ?? 0} 字段 /{" "}
                      {tpl.latestVersion?.stepsSchema.length ?? 0} 节点
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      <span
                        className={`badge ${tpl.enabled ? "badge-active" : "badge-disabled"}`}
                      >
                        {tpl.enabled ? "已启用" : "已停用"}
                      </span>
                    </td>
                    <td style={{ padding: "10px 6px" }}>
                      <div className="actions">
                        <button
                          type="button"
                          className="button secondary compact"
                          onClick={() => openEdit(tpl)}
                          disabled={busy}
                        >
                          编辑发版
                        </button>
                        <button
                          type="button"
                          className="button secondary compact"
                          onClick={() => toggleEnabled(tpl)}
                          disabled={busy}
                        >
                          {tpl.enabled ? "停用" : "启用"}
                        </button>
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
          pageSize={10}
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
