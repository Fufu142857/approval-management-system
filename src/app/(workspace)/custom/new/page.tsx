"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, errorMessage, handleSessionError } from "@/lib/api-client";
import { Field, Notice } from "@/components/ui";

type TemplateField = {
  field_key: string;
  label: string;
  field_type: "text" | "textarea" | "number" | "date" | "select" | "attachment";
  required: boolean;
  options?: string[];
  default_value?: string;
};

type TemplateOption = {
  id: string;
  name: string;
  description: string;
  currentVersion: number;
  latestVersion: {
    id: string;
    version: number;
    fieldsSchema: TemplateField[];
    stepsSchema: { seq_no: number; name: string; approver_rule: string }[];
  } | null;
};

type AttachmentItem = {
  id: string;
  fieldKey: string;
  originalFilename: string;
  sizeBytes: number;
};

type DraftDetail = {
  id: string;
  appNo: string;
  title: string;
  status: string;
  version: number;
  templateId: string;
  templateName: string;
  templateVersion: number;
  fieldsSchema: TemplateField[];
  fieldValues: Record<string, string | number | boolean | null>;
  attachments: AttachmentItem[];
};

function CustomNewInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const draftIdParam = searchParams.get("draftId");

  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [fieldsSchema, setFieldsSchema] = useState<TemplateField[]>([]);

  const [draftId, setDraftId] = useState<string | null>(draftIdParam);
  const [version, setVersion] = useState<number>(1);
  const [title, setTitle] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Load available templates or existing draft
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setError("");
      try {
        const tplRes = await api<{ items: TemplateOption[] }>(
          "/custom-templates?mode=available&pageSize=100",
        );
        if (cancelled) return;
        setTemplates(tplRes.items);

        if (draftIdParam) {
          const detail = await api<DraftDetail>(
            `/custom-applications/${draftIdParam}`,
          );
          if (cancelled) return;
          setDraftId(detail.id);
          setVersion(detail.version);
          setTitle(detail.title);
          setSelectedTemplateId(detail.templateId);
          setFieldsSchema(detail.fieldsSchema);
          const mapped: Record<string, string> = {};
          for (const [k, v] of Object.entries(detail.fieldValues ?? {})) {
            mapped[k] = v === null || v === undefined ? "" : String(v);
          }
          setValues(mapped);
          setAttachments(detail.attachments);
        } else if (tplRes.items.length > 0) {
          const first = tplRes.items[0];
          setSelectedTemplateId(first.id);
          const schema = first.latestVersion?.fieldsSchema ?? [];
          setFieldsSchema(schema);
          setTitle(`${first.name}申请`);
          const initVals: Record<string, string> = {};
          for (const f of schema) {
            if (f.default_value) initVals[f.field_key] = f.default_value;
          }
          setValues(initVals);
        }
      } catch (err) {
        if (!cancelled && !handleSessionError(err)) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [draftIdParam]);

  function onSelectTemplate(tplId: string) {
    setSelectedTemplateId(tplId);
    const tpl = templates.find((t) => t.id === tplId);
    const schema = tpl?.latestVersion?.fieldsSchema ?? [];
    setFieldsSchema(schema);
    if (tpl) setTitle(`${tpl.name}申请`);
    const initVals: Record<string, string> = {};
    for (const f of schema) {
      if (f.default_value) initVals[f.field_key] = f.default_value;
    }
    setValues(initVals);
  }

  function buildPayloadValues() {
    const out: Record<string, string | number | null> = {};
    for (const f of fieldsSchema) {
      if (f.field_type === "attachment") continue;
      const raw = values[f.field_key] ?? "";
      if (f.field_type === "number") {
        out[f.field_key] = raw.trim() === "" ? null : Number(raw);
      } else {
        out[f.field_key] = raw;
      }
    }
    return out;
  }

  async function saveDraft(): Promise<{ id: string; version: number } | null> {
    setError("");
    setNotice("");
    if (!selectedTemplateId) {
      setError("请先选择一个审批模板");
      return null;
    }
    if (!draftId) {
      const res = await api<{ id: string; version: number }>(
        "/custom-applications",
        {
          method: "POST",
          body: JSON.stringify({
            templateId: selectedTemplateId,
            title: title.trim(),
            fieldValues: buildPayloadValues(),
          }),
        },
      );
      setDraftId(res.id);
      setVersion(res.version);
      return res;
    } else {
      const res = await api<{ id: string; version: number }>(
        `/custom-applications/${draftId}`,
        {
          method: "PUT",
          body: JSON.stringify({
            version,
            title: title.trim(),
            fieldValues: buildPayloadValues(),
          }),
        },
      );
      setVersion(res.version);
      return res;
    }
  }

  async function handleSaveClick() {
    setBusy(true);
    try {
      const saved = await saveDraft();
      if (saved) setNotice("草稿已保存。");
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitClick(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = await saveDraft();
      if (!saved) return;
      await api(`/custom-applications/${saved.id}`, {
        method: "POST",
        body: JSON.stringify({ action: "submit", version: saved.version }),
      });
      router.push(`/custom/applications/${saved.id}`);
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(fieldKey: string, file: File) {
    setBusy(true);
    setError("");
    try {
      let currentId = draftId;
      let currentVersion = version;
      if (!currentId) {
        const saved = await saveDraft();
        if (!saved) return;
        currentId = saved.id;
        currentVersion = saved.version;
      }
      const form = new FormData();
      form.append("file", file);
      form.append("fieldKey", fieldKey);
      form.append("version", String(currentVersion));
      const res = await api<{ attachment: AttachmentItem; version: number }>(
        `/custom-applications/${currentId}/attachments`,
        { method: "POST", body: form },
      );
      setVersion(res.version);
      setAttachments((prev) => [...prev, res.attachment]);
      setNotice(`附件「${res.attachment.originalFilename}」上传成功。`);
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAttachment(attId: string) {
    if (!draftId) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ version: number }>(
        `/custom-applications/${draftId}/attachments/${attId}?version=${version}`,
        { method: "DELETE" },
      );
      setVersion(res.version);
      setAttachments((prev) => prev.filter((a) => a.id !== attId));
    } catch (err) {
      if (!handleSessionError(err)) setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div className="panel">正在加载模板信息…</div>;
  }

  return (
    <form className="panel stack" onSubmit={handleSubmitClick}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h2>{draftId ? "编辑自定义审批草稿" : "发起自定义审批"}</h2>
        <Link
          href="/custom/applications"
          className="button secondary compact"
          prefetch={false}
        >
          返回申请列表
        </Link>
      </div>

      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}

      {templates.length === 0 && !draftId ? (
        <p className="muted">
          当前暂无可用的自定义审批模板，请联系管理员在管理后台配置并启用模板。
        </p>
      ) : (
        <>
          <Field label="选择审批模板" name="templateId">
            <select
              id="templateId"
              value={selectedTemplateId}
              disabled={!!draftId}
              onChange={(e) => onSelectTemplate(e.target.value)}
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (v{t.currentVersion})
                </option>
              ))}
            </select>
          </Field>

          <Field label="申请标题" name="title">
            <input
              id="title"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="请输入申请标题"
            />
          </Field>

          {fieldsSchema.map((f) => {
            const val = values[f.field_key] ?? "";
            const label = `${f.label}${f.required ? " *" : ""}`;
            if (f.field_type === "attachment") {
              const fieldAtts = attachments.filter(
                (a) => a.fieldKey === f.field_key,
              );
              return (
                <Field
                  key={f.field_key}
                  label={label}
                  name={`f-${f.field_key}`}
                  hint="支持 JPEG / PNG / PDF，单件最大 10 MiB"
                >
                  <input
                    id={`f-${f.field_key}`}
                    type="file"
                    accept=".jpg,.jpeg,.png,.pdf"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUpload(f.field_key, file);
                      e.target.value = "";
                    }}
                  />
                  {fieldAtts.length > 0 && (
                    <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                      {fieldAtts.map((a) => (
                        <li key={a.id} style={{ marginBottom: 4 }}>
                          {a.originalFilename} ({Math.ceil(a.sizeBytes / 1024)}{" "}
                          KB){" "}
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => handleDeleteAttachment(a.id)}
                            disabled={busy}
                          >
                            删除
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Field>
              );
            }
            if (f.field_type === "textarea") {
              return (
                <Field
                  key={f.field_key}
                  label={label}
                  name={`f-${f.field_key}`}
                >
                  <textarea
                    id={`f-${f.field_key}`}
                    rows={3}
                    required={f.required}
                    value={val}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        [f.field_key]: e.target.value,
                      }))
                    }
                  />
                </Field>
              );
            }
            if (f.field_type === "select") {
              return (
                <Field
                  key={f.field_key}
                  label={label}
                  name={`f-${f.field_key}`}
                >
                  <select
                    id={`f-${f.field_key}`}
                    required={f.required}
                    value={val}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        [f.field_key]: e.target.value,
                      }))
                    }
                  >
                    <option value="">请选择</option>
                    {(f.options ?? []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </Field>
              );
            }
            return (
              <Field key={f.field_key} label={label} name={`f-${f.field_key}`}>
                <input
                  id={`f-${f.field_key}`}
                  type={
                    f.field_type === "number"
                      ? "number"
                      : f.field_type === "date"
                        ? "date"
                        : "text"
                  }
                  step={f.field_type === "number" ? "any" : undefined}
                  required={f.required}
                  value={val}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [f.field_key]: e.target.value,
                    }))
                  }
                />
              </Field>
            );
          })}

          <div className="actions">
            <button
              type="button"
              className="button secondary"
              onClick={handleSaveClick}
              disabled={busy}
            >
              保存草稿
            </button>
            <button type="submit" className="button" disabled={busy}>
              {busy ? "处理中…" : "提交审批"}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

export default function CustomNewPage() {
  return (
    <Suspense fallback={<div className="panel">加载中…</div>}>
      <CustomNewInner />
    </Suspense>
  );
}
