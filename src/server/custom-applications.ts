// Code by Hand

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  maxApplicationAttachmentBytes,
  maxAttachments,
  type Attachment,
} from "../lib/attachments";
import { pageSchema } from "../lib/identity";
import {
  attachmentRoot,
  lockAttachmentStorage,
  tryCollectAttachmentGarbage,
  writeAttachmentObject,
} from "./attachment-storage";
import { validateAttachment } from "./attachment-validation";
import { requireBusinessActor } from "./business-auth";
import { type TemplateField, type TemplateStep } from "./custom-templates";
import { transaction } from "./db";
import { ApiError } from "./errors";

// 1. Zod check Schema
export const customFieldValuesSchema = z.record(
  z.string().min(1).max(50),
  z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]),
);

export const createCustomDraftSchema = z.strictObject({
  templateId: z.uuid(),
  title: z.string().trim().max(200).default(""),
  fieldValues: customFieldValuesSchema.default({}),
});

export const updateCustomDraftSchema = z.strictObject({
  version: z.number().int().min(1),
  title: z.string().trim().max(200),
  fieldValues: customFieldValuesSchema,
});

export const customActionSchema = z.strictObject({
  action: z.enum(["submit", "approve", "reject", "withdraw", "resubmit"]),
  version: z.number().int().min(1).optional(),
  opinion: z.string().trim().max(2000).optional().default(""),
});

export const customListSchema = pageSchema.extend({
  scope: z.enum(["mine", "todo", "done"]).default("mine"),
  status: z
    .enum(["draft", "pending", "approved", "rejected", "withdrawn"])
    .optional(),
  keyword: z.string().trim().max(80).optional(),
});

export type RouteStepSnapshot = {
  stepId: string;
  seqNo: number;
  stepName: string;
  approverRule: TemplateStep["approver_rule"];
  approverId: string;
  approverName: string;
};

export type RouteSnapshot = {
  templateId: string;
  templateName: string;
  templateVersion: number;
  versionId: string;
  steps: RouteStepSnapshot[];
};

export type CustomLogItem = {
  id: string;
  appId: string;
  version: number;
  stepId: string | null;
  approverId: string;
  approverName: string;
  actorId: string;
  actorName: string;
  action: "submit" | "approve" | "reject" | "withdraw";
  status: "pending" | "approved" | "rejected" | "invalidated" | "logged";
  opinion: string;
  createdAt: string;
  handledAt: string;
};

export type CustomAttachmentItem = {
  id: string;
  appId: string;
  fieldKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
};

// 2. Dynamic field validation & route snapshot resolver
function validateDynamicFields(
  fields: TemplateField[],
  values: Record<string, string | number | boolean | null>,
  attachmentFieldKeys: Set<string>,
  strictSubmit: boolean,
) {
  for (const field of fields) {
    const raw = values[field.field_key];

    if (field.field_type === "attachment") {
      if (
        strictSubmit &&
        field.required &&
        !attachmentFieldKeys.has(field.field_key)
      ) {
        throw new ApiError(
          400,
          "MISSING_ATTACHMENT",
          `请上传必填附件「${field.label}」`,
        );
      }
      continue;
    }

    const empty =
      raw === undefined || raw === null || String(raw).trim() === "";
    if (empty) {
      if (strictSubmit && field.required) {
        throw new ApiError(
          400,
          "MISSING_FIELD",
          `请填写必填字段「${field.label}」`,
        );
      }
      continue;
    }

    if (field.field_type === "number") {
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        throw new ApiError(
          400,
          "INVALID_FIELD",
          `字段「${field.label}」必须是有效数字`,
        );
      }
      if (field.validation?.min !== undefined && num < field.validation.min) {
        throw new ApiError(
          400,
          "INVALID_FIELD",
          `字段「${field.label}」不能小于 ${field.validation.min}`,
        );
      }
      if (field.validation?.max !== undefined && num > field.validation.max) {
        throw new ApiError(
          400,
          "INVALID_FIELD",
          `字段「${field.label}」不能大于 ${field.validation.max}`,
        );
      }
    } else if (field.field_type === "date") {
      if (!z.iso.date().safeParse(String(raw)).success) {
        throw new ApiError(
          400,
          "INVALID_FIELD",
          `字段「${field.label}」须为有效日期，格式为 YYYY-MM-DD`,
        );
      }
    } else if (field.field_type === "select") {
      if (field.options && !field.options.includes(String(raw))) {
        throw new ApiError(
          400,
          "INVALID_FIELD",
          `字段「${field.label}」所选值不在可选范围内`,
        );
      }
    } else if (
      field.validation?.maxLength &&
      String(raw).length > field.validation.maxLength
    ) {
      throw new ApiError(
        400,
        "INVALID_FIELD",
        `字段「${field.label}」长度不能超过 ${field.validation.maxLength}`,
      );
    }
  }
}

async function resolveApproverForStep(
  client: PoolClient,
  step: TemplateStep,
  departmentId: string,
): Promise<{ id: string; fullName: string }> {
  if (step.approver_rule === "specific_user") {
    if (!step.approver_user_id) {
      throw new ApiError(
        400,
        "NO_APPROVER",
        `节点「${step.name}」未配置指定审批人`,
      );
    }
    const res = await client.query<{ id: string; fullName: string }>(
      `SELECT id, full_name AS "fullName" FROM users
       WHERE id = $1 AND registration_status = 'active'`,
      [step.approver_user_id],
    );
    if (!res.rows[0]) {
      throw new ApiError(
        400,
        "NO_APPROVER",
        `节点「${step.name}」指定审批人不可用`,
      );
    }
    return res.rows[0];
  }

  const roleCode =
    step.approver_rule === "dept_head" ? "department_head" : step.approver_rule;
  const scopedByDept = step.approver_rule === "dept_head";

  const res = await client.query<{ id: string; fullName: string }>(
    scopedByDept
      ? `SELECT u.id, u.full_name AS "fullName"
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE u.registration_status = 'active'
           AND u.department_id = $1
           AND ur.role_code = $2`
      : `SELECT u.id, u.full_name AS "fullName"
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE u.registration_status = 'active'
           AND ur.role_code = $1`,
    scopedByDept ? [departmentId, roleCode] : [roleCode],
  );

  if (res.rowCount === 0) {
    throw new ApiError(
      400,
      "NO_APPROVER",
      `节点「${step.name}」找不到可用的审批人`,
    );
  }
  if ((res.rowCount ?? 0) > 1) {
    throw new ApiError(
      400,
      "AMBIGUOUS_APPROVER",
      `节点「${step.name}」匹配到多名候选审批人，无法确定唯一审批人`,
    );
  }
  return res.rows[0];
}

async function buildRouteSnapshot(
  client: PoolClient,
  templateId: string,
  templateName: string,
  templateVersion: number,
  versionId: string,
  steps: TemplateStep[],
  applicantId: string,
  departmentId: string,
): Promise<RouteSnapshot> {
  const sorted = [...steps].sort((a, b) => a.seq_no - b.seq_no);
  const resolvedSteps: RouteStepSnapshot[] = [];

  for (const step of sorted) {
    const approver = await resolveApproverForStep(client, step, departmentId);
    if (approver.id === applicantId) {
      throw new ApiError(
        400,
        "SELF_APPROVAL_FORBIDDEN",
        `节点「${step.name}」解析到申请人本人，系统禁止自审`,
      );
    }
    resolvedSteps.push({
      stepId: randomUUID(),
      seqNo: step.seq_no,
      stepName: step.name,
      approverRule: step.approver_rule,
      approverId: approver.id,
      approverName: approver.fullName,
    });
  }

  return {
    templateId,
    templateName,
    templateVersion,
    versionId,
    steps: resolvedSteps,
  };
}

async function insertNotification(
  client: PoolClient,
  recipientId: string,
  appId: string,
  eventKey: string,
  kind:
    | "approval.pending"
    | "application.approved"
    | "application.rejected"
    | "application.withdrawn",
  title: string,
) {
  await client.query(
    `INSERT INTO notifications (recipient_id, app_id, event_key, kind, title)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (recipient_id, event_key) DO NOTHING`,
    [recipientId, appId, eventKey, kind, title.slice(0, 240)],
  );
}

async function ensureCustomAccess(
  client: PoolClient,
  appId: string,
  actorId: string,
) {
  const rowRes = await client.query<{
    appId: string;
    applicantId: string;
    status: string;
  }>(
    `SELECT a.id AS "appId", a.applicant_id AS "applicantId", a.status
     FROM applications a
     JOIN approval_custom ac ON ac.app_id = a.id
     WHERE a.id = $1 AND a.type = 'custom'`,
    [appId],
  );
  const row = rowRes.rows[0];
  if (!row) {
    throw new ApiError(404, "NOT_FOUND", "自定义申请不存在");
  }
  if (row.applicantId === actorId) {
    return row;
  }
  if (row.status === "draft") {
    throw new ApiError(403, "FORBIDDEN", "无权访问他人草稿");
  }
  // Only approvers who have an activated task/log record may read body/attachments
  const logRes = await client.query(
    "SELECT 1 FROM custom_log WHERE app_id = $1 AND approver_id = $2 LIMIT 1",
    [appId, actorId],
  );
  if (!logRes.rowCount) {
    throw new ApiError(403, "FORBIDDEN", "无权访问该申请内容");
  }
  return row;
}

// 3. Create custom draft (locks latest published template version)
export async function createCustomDraft(
  token: string | undefined,
  input: z.infer<typeof createCustomDraftSchema>,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);

    const tplRes = await client.query<{
      id: string;
      name: string;
      enabled: boolean;
      department_id: string[] | null;
      current_version: number;
    }>(
      "SELECT id, name, enabled, department_id, current_version FROM process_templates WHERE id = $1 FOR SHARE",
      [input.templateId],
    );
    const tpl = tplRes.rows[0];
    if (!tpl || !tpl.enabled) {
      throw new ApiError(
        400,
        "TEMPLATE_UNAVAILABLE",
        "所选审批模板不存在或已停用",
      );
    }
    const deptAllowed =
      !tpl.department_id ||
      tpl.department_id.length === 0 ||
      tpl.department_id.includes(actor.departmentId);
    if (!deptAllowed) {
      throw new ApiError(403, "FORBIDDEN", "当前部门无权发起该审批模板");
    }

    const verRes = await client.query<{
      id: string;
      version: number;
      process_fields: TemplateField[] | null;
    }>(
      `SELECT id, version, process_fields
       FROM process_instances
       WHERE template_id = $1 AND status = 'published'
       ORDER BY version DESC
       LIMIT 1`,
      [tpl.id],
    );
    const ver = verRes.rows[0];
    if (!ver) {
      throw new ApiError(400, "TEMPLATE_UNPUBLISHED", "该模板尚未发布可用版本");
    }

    validateDynamicFields(
      ver.process_fields ?? [],
      input.fieldValues,
      new Set(),
      false,
    );

    const appRes = await client.query<{
      id: string;
      appNo: string;
      version: number;
    }>(
      `INSERT INTO applications (title, applicant_id, department_id, type, status)
       VALUES ($1, $2, $3, 'custom', 'draft')
       RETURNING id, app_no AS "appNo", version`,
      [input.title || `${tpl.name}申请`, actor.id, actor.departmentId],
    );
    const app = appRes.rows[0];

    await client.query(
      `INSERT INTO approval_custom (
         app_id, title, template_id, process_version_id, applicant_id, department_id,
         status, applicant_field_values, rule_version, submitted_version, route_snapshot
       ) VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7::jsonb, $8, 2, '{}'::jsonb)`,
      [
        app.id,
        input.title || `${tpl.name}申请`,
        tpl.id,
        ver.id,
        actor.id,
        actor.departmentId,
        JSON.stringify(input.fieldValues),
        `custom-v${ver.version}`,
      ],
    );

    return {
      id: app.id,
      appNo: app.appNo,
      version: app.version,
      status: "draft" as const,
    };
  });
}

// 4. Update custom draft
export async function updateCustomDraft(
  token: string | undefined,
  appId: string,
  input: z.infer<typeof updateCustomDraftSchema>,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);

    const appRes = await client.query<{
      id: string;
      applicantId: string;
      status: string;
      version: number;
      processVersionId: string;
    }>(
      `SELECT a.id, a.applicant_id AS "applicantId", a.status, a.version,
              ac.process_version_id AS "processVersionId"
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       WHERE a.id = $1 AND a.type = 'custom'
       FOR UPDATE OF a, ac`,
      [appId],
    );
    const app = appRes.rows[0];
    if (!app) throw new ApiError(404, "NOT_FOUND", "申请不存在");
    if (app.applicantId !== actor.id)
      throw new ApiError(403, "FORBIDDEN", "仅本人可编辑草稿");
    if (app.status !== "draft")
      throw new ApiError(409, "INVALID_STATUS", "仅草稿状态允许修改");
    if (app.version !== input.version)
      throw new ApiError(409, "VERSION_CONFLICT", "申请已被更新，请刷新后重试");

    const verRes = await client.query<{
      process_fields: TemplateField[] | null;
    }>("SELECT process_fields FROM process_instances WHERE id = $1", [
      app.processVersionId,
    ]);
    validateDynamicFields(
      verRes.rows[0]?.process_fields ?? [],
      input.fieldValues,
      new Set(),
      false,
    );

    const nextVersion = app.version + 1;
    await client.query(
      "UPDATE applications SET title = $1, version = $2, updated_at = now() WHERE id = $3",
      [input.title, nextVersion, appId],
    );
    await client.query(
      "UPDATE approval_custom SET title = $1, applicant_field_values = $2::jsonb WHERE app_id = $3",
      [input.title, JSON.stringify(input.fieldValues), appId],
    );

    return { id: appId, version: nextVersion };
  });
}

// 5. Delete custom draft
export async function deleteCustomDraft(
  token: string | undefined,
  appId: string,
  version: number,
) {
  const result = await transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    await lockAttachmentStorage(client);

    const appRes = await client.query<{
      id: string;
      applicantId: string;
      status: string;
      version: number;
    }>(
      `SELECT a.id, a.applicant_id AS "applicantId", a.status, a.version
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       WHERE a.id = $1 AND a.type = 'custom'
       FOR UPDATE OF a, ac`,
      [appId],
    );
    const app = appRes.rows[0];
    if (!app) throw new ApiError(404, "NOT_FOUND", "申请不存在");
    if (app.applicantId !== actor.id)
      throw new ApiError(403, "FORBIDDEN", "仅本人可删除草稿");
    if (app.status !== "draft")
      throw new ApiError(409, "INVALID_STATUS", "仅草稿状态允许删除");
    if (app.version !== version)
      throw new ApiError(
        409,
        "VERSION_CONFLICT",
        "申请版本已变化，请刷新后重试",
      );

    await client.query("DELETE FROM custom_attachment WHERE app_id = $1", [
      appId,
    ]);
    await client.query("DELETE FROM approval_custom WHERE app_id = $1", [
      appId,
    ]);
    await client.query("DELETE FROM applications WHERE id = $1", [appId]);
    return { id: appId, deleted: true };
  });

  await tryCollectAttachmentGarbage();
  return result;
}

// 6. State machine actions: submit / approve / reject / withdraw / resubmit
export async function performCustomAction(
  token: string | undefined,
  appId: string,
  input: z.infer<typeof customActionSchema>,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);

    const appRes = await client.query<{
      id: string;
      appNo: string;
      title: string;
      applicantId: string;
      departmentId: string;
      status: "draft" | "pending" | "approved" | "rejected" | "withdrawn";
      version: number;
      templateId: string;
      processVersionId: string;
      fieldValues: Record<string, string | number | boolean | null> | null;
      currentSeqNo: string | null;
      routeSnapshot: RouteSnapshot | Record<string, never>;
    }>(
      `SELECT a.id, a.app_no AS "appNo", a.title, a.applicant_id AS "applicantId",
              a.department_id AS "departmentId", a.status, a.version,
              ac.template_id AS "templateId", ac.process_version_id AS "processVersionId",
              ac.applicant_field_values AS "fieldValues", ac.current_seq_no AS "currentSeqNo",
              ac.route_snapshot AS "routeSnapshot"
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       WHERE a.id = $1 AND a.type = 'custom'
       FOR UPDATE OF a, ac`,
      [appId],
    );
    const app = appRes.rows[0];
    if (!app) throw new ApiError(404, "NOT_FOUND", "自定义申请不存在");

    if (input.version !== undefined && app.version !== input.version) {
      throw new ApiError(
        409,
        "VERSION_CONFLICT",
        "申请状态已更新，请刷新后重试",
      );
    }

    // --- SUBMIT ---
    if (input.action === "submit") {
      if (app.applicantId !== actor.id) {
        throw new ApiError(403, "FORBIDDEN", "仅申请人本人可提交");
      }
      if (app.status !== "draft") {
        throw new ApiError(409, "INVALID_STATUS", "当前状态不可重复提交");
      }
      if (!app.title.trim()) {
        throw new ApiError(400, "MISSING_TITLE", "申请标题不能为空");
      }

      const tplRes = await client.query<{
        enabled: boolean;
        department_id: string[] | null;
      }>(
        "SELECT enabled, department_id FROM process_templates WHERE id = $1 FOR SHARE",
        [app.templateId],
      );
      const tpl = tplRes.rows[0];
      if (!tpl || !tpl.enabled) {
        throw new ApiError(
          400,
          "TEMPLATE_UNAVAILABLE",
          "所选审批模板不存在或已停用",
        );
      }
      const deptAllowed =
        !tpl.department_id ||
        tpl.department_id.length === 0 ||
        tpl.department_id.includes(actor.departmentId);
      if (!deptAllowed) {
        throw new ApiError(403, "FORBIDDEN", "当前部门无权发起该审批模板");
      }

      // Always read the frozen template version bound to this application
      const verRes = await client.query<{
        id: string;
        version: number;
        process_fields: TemplateField[] | null;
        process_steps: TemplateStep[] | null;
        templateName: string;
      }>(
        `SELECT pi.id, pi.version, pi.process_fields, pi.process_steps, pt.name AS "templateName"
         FROM process_instances pi
         JOIN process_templates pt ON pt.id = pi.template_id
         WHERE pi.id = $1`,
        [app.processVersionId],
      );
      const ver = verRes.rows[0];
      if (!ver) {
        throw new ApiError(
          400,
          "VERSION_NOT_FOUND",
          "绑定的流程模板版本不存在",
        );
      }

      const attRes = await client.query<{ fieldKey: string }>(
        'SELECT field_key AS "fieldKey" FROM custom_attachment WHERE app_id = $1',
        [appId],
      );
      const attKeys = new Set(attRes.rows.map((r) => r.fieldKey));
      validateDynamicFields(
        ver.process_fields ?? [],
        app.fieldValues ?? {},
        attKeys,
        true,
      );

      const snapshot = await buildRouteSnapshot(
        client,
        app.templateId,
        ver.templateName,
        ver.version,
        ver.id,
        ver.process_steps ?? [],
        actor.id,
        actor.departmentId,
      );

      const firstStep = snapshot.steps[0];
      const nextVersion = app.version + 1;

      await client.query(
        `UPDATE applications
         SET status = 'pending', submitted_at = clock_timestamp(),
             version = $1, updated_at = clock_timestamp(), department_id = $3
         WHERE id = $2`,
        [nextVersion, appId, actor.departmentId],
      );
      await client.query(
        `UPDATE approval_custom
         SET status = 'pending', current_seq_no = $1,
             submitted_version = $2, route_snapshot = $3::jsonb, department_id = $5
         WHERE app_id = $4`,
        [
          firstStep.stepId,
          nextVersion,
          JSON.stringify(snapshot),
          appId,
          actor.departmentId,
        ],
      );

      // Append submit log & first pending task
      await client.query(
        `INSERT INTO custom_log (app_id, version, current_seq_no, approver_id, actor_id, action, status, opinion)
         VALUES ($1, $2, NULL, $3, $3, 'submit', 'logged', '')`,
        [appId, nextVersion, actor.id],
      );
      await client.query(
        `INSERT INTO custom_log (app_id, version, current_seq_no, approver_id, actor_id, action, status, opinion)
         VALUES ($1, $2, $3, $4, $5, 'submit', 'pending', '')`,
        [appId, nextVersion, firstStep.stepId, firstStep.approverId, actor.id],
      );

      await insertNotification(
        client,
        firstStep.approverId,
        appId,
        `custom:${appId}:step:${firstStep.stepId}:pending`,
        "approval.pending",
        `待审批：${app.title}（${app.appNo}）`,
      );

      return {
        id: appId,
        status: "pending" as const,
        version: nextVersion,
        routeSnapshot: snapshot,
      };
    }

    // --- APPROVE / REJECT ---
    if (input.action === "approve" || input.action === "reject") {
      if (app.status !== "pending") {
        throw new ApiError(
          409,
          "INVALID_STATUS",
          "当前申请不在审批中，无法审批",
        );
      }
      if (app.applicantId === actor.id) {
        throw new ApiError(
          403,
          "SELF_APPROVAL_FORBIDDEN",
          "申请人不得审批自己的申请",
        );
      }
      if (input.action === "reject" && !input.opinion.trim()) {
        throw new ApiError(400, "OPINION_REQUIRED", "驳回申请必须填写审批理由");
      }

      const snapshot = app.routeSnapshot as RouteSnapshot;
      const steps = snapshot.steps ?? [];
      const currentIdx = steps.findIndex((s) => s.stepId === app.currentSeqNo);
      if (currentIdx === -1) {
        throw new ApiError(409, "INVALID_STEP", "当前审批节点状态异常");
      }
      const currentStep = steps[currentIdx];
      if (currentStep.approverId !== actor.id) {
        throw new ApiError(403, "FORBIDDEN", "仅当前节点指定审批人可操作");
      }

      const pendingTaskRes = await client.query<{ id: string }>(
        `SELECT id FROM custom_log
         WHERE app_id = $1 AND current_seq_no = $2 AND status = 'pending'
         FOR UPDATE`,
        [appId, currentStep.stepId],
      );
      if (!pendingTaskRes.rowCount) {
        throw new ApiError(
          409,
          "ALREADY_HANDLED",
          "该节点已被处理，请勿重复操作",
        );
      }

      const nextVersion = app.version + 1;

      if (input.action === "reject") {
        await client.query(
          `UPDATE custom_log
           SET action = 'reject', status = 'rejected', actor_id = $1,
               opinion = $2, handled_at = clock_timestamp()
           WHERE id = $3`,
          [actor.id, input.opinion, pendingTaskRes.rows[0].id],
        );
        await client.query(
          "UPDATE applications SET status = 'rejected', version = $1, updated_at = clock_timestamp() WHERE id = $2",
          [nextVersion, appId],
        );
        await client.query(
          "UPDATE approval_custom SET status = 'rejected', current_seq_no = NULL WHERE app_id = $1",
          [appId],
        );
        await insertNotification(
          client,
          app.applicantId,
          appId,
          `custom:${appId}:rejected:${nextVersion}`,
          "application.rejected",
          `已驳回：${app.title}（${app.appNo}）`,
        );
        return { id: appId, status: "rejected" as const, version: nextVersion };
      }

      // Approve current step
      await client.query(
        `UPDATE custom_log
         SET action = 'approve', status = 'approved', actor_id = $1,
             opinion = $2, handled_at = clock_timestamp()
         WHERE id = $3`,
        [actor.id, input.opinion, pendingTaskRes.rows[0].id],
      );

      const nextStep = steps[currentIdx + 1];
      if (nextStep) {
        await client.query(
          "UPDATE applications SET version = $1, updated_at = clock_timestamp() WHERE id = $2",
          [nextVersion, appId],
        );
        await client.query(
          "UPDATE approval_custom SET current_seq_no = $1 WHERE app_id = $2",
          [nextStep.stepId, appId],
        );
        await client.query(
          `INSERT INTO custom_log (app_id, version, current_seq_no, approver_id, actor_id, action, status, opinion)
           VALUES ($1, $2, $3, $4, $5, 'submit', 'pending', '')`,
          [appId, nextVersion, nextStep.stepId, nextStep.approverId, actor.id],
        );
        await insertNotification(
          client,
          nextStep.approverId,
          appId,
          `custom:${appId}:step:${nextStep.stepId}:pending`,
          "approval.pending",
          `待审批：${app.title}（${app.appNo}）`,
        );
        return { id: appId, status: "pending" as const, version: nextVersion };
      }

      // Final step approved
      await client.query(
        "UPDATE applications SET status = 'approved', version = $1, updated_at = clock_timestamp() WHERE id = $2",
        [nextVersion, appId],
      );
      await client.query(
        "UPDATE approval_custom SET status = 'approved', current_seq_no = NULL WHERE app_id = $1",
        [appId],
      );
      await insertNotification(
        client,
        app.applicantId,
        appId,
        `custom:${appId}:approved:${nextVersion}`,
        "application.approved",
        `已通过：${app.title}（${app.appNo}）`,
      );
      return { id: appId, status: "approved" as const, version: nextVersion };
    }

    // --- WITHDRAW ---
    if (input.action === "withdraw") {
      if (app.applicantId !== actor.id) {
        throw new ApiError(403, "FORBIDDEN", "仅申请人本人可撤回");
      }
      if (app.status !== "pending") {
        throw new ApiError(409, "INVALID_STATUS", "仅审批中的申请可撤回");
      }

      const nextVersion = app.version + 1;
      const pendingApprovers = await client.query<{ approverId: string }>(
        `UPDATE custom_log
         SET status = 'invalidated', handled_at = clock_timestamp()
         WHERE app_id = $1 AND status = 'pending'
         RETURNING approver_id AS "approverId"`,
        [appId],
      );

      await client.query(
        `INSERT INTO custom_log (app_id, version, current_seq_no, approver_id, actor_id, action, status, opinion)
         VALUES ($1, $2, NULL, $3, $3, 'withdraw', 'logged', $4)`,
        [appId, nextVersion, actor.id, input.opinion],
      );
      await client.query(
        "UPDATE applications SET status = 'withdrawn', version = $1, updated_at = clock_timestamp() WHERE id = $2",
        [nextVersion, appId],
      );
      await client.query(
        "UPDATE approval_custom SET status = 'withdrawn', current_seq_no = NULL WHERE app_id = $1",
        [appId],
      );

      for (const row of pendingApprovers.rows) {
        await insertNotification(
          client,
          row.approverId,
          appId,
          `custom:${appId}:withdrawn:${nextVersion}`,
          "application.withdrawn",
          `已撤回：${app.title}（${app.appNo}）`,
        );
      }

      return { id: appId, status: "withdrawn" as const, version: nextVersion };
    }

    // --- RESUBMIT (clone into a brand-new draft linked to original) ---
    if (app.applicantId !== actor.id) {
      throw new ApiError(403, "FORBIDDEN", "仅申请人本人可复制重提");
    }
    if (app.status !== "rejected" && app.status !== "withdrawn") {
      throw new ApiError(
        409,
        "INVALID_STATUS",
        "仅已驳回或已撤回的申请支持复制重提",
      );
    }

    const tplRes = await client.query<{
      id: string;
      enabled: boolean;
      department_id: string[] | null;
    }>(
      "SELECT id, enabled, department_id FROM process_templates WHERE id = $1 FOR SHARE",
      [app.templateId],
    );
    const tpl = tplRes.rows[0];
    if (!tpl || !tpl.enabled) {
      throw new ApiError(
        400,
        "TEMPLATE_UNAVAILABLE",
        "原审批模板已停用，无法重提",
      );
    }
    const deptAllowed =
      !tpl.department_id ||
      tpl.department_id.length === 0 ||
      tpl.department_id.includes(actor.departmentId);
    if (!deptAllowed) {
      throw new ApiError(403, "FORBIDDEN", "当前部门无权发起该审批模板");
    }

    const latestVerRes = await client.query<{ id: string; version: number }>(
      `SELECT id, version FROM process_instances
       WHERE template_id = $1 AND status = 'published'
       ORDER BY version DESC LIMIT 1`,
      [tpl.id],
    );
    const latestVer = latestVerRes.rows[0];
    if (!latestVer) {
      throw new ApiError(400, "TEMPLATE_UNPUBLISHED", "模板无可用发布版本");
    }

    const newAppRes = await client.query<{
      id: string;
      appNo: string;
      version: number;
    }>(
      `INSERT INTO applications (title, applicant_id, department_id, type, status)
       VALUES ($1, $2, $3, 'custom', 'draft')
       RETURNING id, app_no AS "appNo", version`,
      [app.title, actor.id, actor.departmentId],
    );
    const newApp = newAppRes.rows[0];

    await client.query(
      `INSERT INTO approval_custom (
         app_id, title, template_id, process_version_id, applicant_id, department_id,
         status, applicant_field_values, resubmitted_from_id, rule_version, submitted_version, route_snapshot
       ) VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7::jsonb, $8, $9, 2, '{}'::jsonb)`,
      [
        newApp.id,
        app.title,
        tpl.id,
        latestVer.id,
        actor.id,
        actor.departmentId,
        JSON.stringify(app.fieldValues ?? {}),
        appId,
        `custom-v${latestVer.version}`,
      ],
    );

    return {
      id: newApp.id,
      appNo: newApp.appNo,
      version: newApp.version,
      status: "draft" as const,
      resubmittedFromId: appId,
    };
  });
}

// 7. List custom applications (mine / todo / done)
export async function listCustomApplications(
  token: string | undefined,
  query: z.infer<typeof customListSchema>,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    const conditions: string[] = ["a.type = 'custom'"];
    const params: unknown[] = [actor.id];

    if (query.scope === "mine") {
      conditions.push("a.applicant_id = $1");
    } else if (query.scope === "todo") {
      conditions.push(
        "a.status = 'pending' AND EXISTS (SELECT 1 FROM custom_log l WHERE l.app_id = a.id AND l.approver_id = $1 AND l.status = 'pending')",
      );
    } else {
      conditions.push(
        "EXISTS (SELECT 1 FROM custom_log l WHERE l.app_id = a.id AND l.approver_id = $1 AND l.status IN ('approved', 'rejected'))",
      );
    }

    if (query.status) {
      params.push(query.status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (query.keyword) {
      params.push(`%${query.keyword}%`);
      conditions.push(
        `(a.title ILIKE $${params.length} OR a.app_no ILIKE $${params.length} OR pt.name ILIKE $${params.length})`,
      );
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;
    const offset = (query.page - 1) * query.pageSize;

    const countRes = await client.query<{ total: number }>(
      `SELECT count(*)::int AS total
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       JOIN process_templates pt ON pt.id = ac.template_id
       ${whereClause}`,
      params,
    );

    const listParams = [...params, query.pageSize, offset];
    const rows = await client.query<{
      id: string;
      appNo: string;
      title: string;
      status: string;
      version: number;
      templateId: string;
      templateName: string;
      applicantId: string;
      applicantName: string;
      departmentName: string;
      createdAt: Date;
      updatedAt: Date;
      submittedAt: Date | null;
      currentSeqNo: string | null;
      routeSnapshot: RouteSnapshot | Record<string, never>;
    }>(
      `SELECT a.id, a.app_no AS "appNo", a.title, a.status, a.version,
              ac.template_id AS "templateId", pt.name AS "templateName",
              a.applicant_id AS "applicantId", u.full_name AS "applicantName",
              d.name AS "departmentName", a.created_at AS "createdAt",
              a.updated_at AS "updatedAt", a.submitted_at AS "submittedAt",
              ac.current_seq_no AS "currentSeqNo", ac.route_snapshot AS "routeSnapshot"
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       JOIN process_templates pt ON pt.id = ac.template_id
       JOIN users u ON u.id = a.applicant_id
       JOIN departments d ON d.id = a.department_id
       ${whereClause}
       ORDER BY a.updated_at DESC, a.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: rows.rows.map((r) => {
        const snap = r.routeSnapshot as RouteSnapshot;
        const curStep =
          snap.steps?.find((s) => s.stepId === r.currentSeqNo) ?? null;
        return {
          id: r.id,
          appNo: r.appNo,
          title: r.title,
          status: r.status,
          version: r.version,
          templateId: r.templateId,
          templateName: r.templateName,
          applicantId: r.applicantId,
          applicantName: r.applicantName,
          departmentName: r.departmentName,
          currentStepName: curStep?.stepName ?? null,
          currentApproverName: curStep?.approverName ?? null,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
        };
      }),
      total: countRes.rows[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  });
}

// 8. Get single custom application detail
export async function getCustomApplicationDetail(
  token: string | undefined,
  appId: string,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    await ensureCustomAccess(client, appId, actor.id);

    const rowRes = await client.query<{
      id: string;
      appNo: string;
      title: string;
      status: "draft" | "pending" | "approved" | "rejected" | "withdrawn";
      version: number;
      applicantId: string;
      applicantName: string;
      departmentId: string;
      departmentName: string;
      templateId: string;
      templateName: string;
      processVersionId: string;
      templateVersion: number;
      fieldsSchema: TemplateField[] | null;
      stepsSchema: TemplateStep[] | null;
      fieldValues: Record<string, string | number | boolean | null> | null;
      currentSeqNo: string | null;
      resubmittedFromId: string | null;
      routeSnapshot: RouteSnapshot | Record<string, never>;
      createdAt: Date;
      updatedAt: Date;
      submittedAt: Date | null;
    }>(
      `SELECT a.id, a.app_no AS "appNo", a.title, a.status, a.version,
              a.applicant_id AS "applicantId", u.full_name AS "applicantName",
              a.department_id AS "departmentId", d.name AS "departmentName",
              ac.template_id AS "templateId", pt.name AS "templateName",
              ac.process_version_id AS "processVersionId", pi.version AS "templateVersion",
              pi.process_fields AS "fieldsSchema", pi.process_steps AS "stepsSchema",
              ac.applicant_field_values AS "fieldValues", ac.current_seq_no AS "currentSeqNo",
              ac.resubmitted_from_id AS "resubmittedFromId", ac.route_snapshot AS "routeSnapshot",
              a.created_at AS "createdAt", a.updated_at AS "updatedAt", a.submitted_at AS "submittedAt"
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       JOIN process_templates pt ON pt.id = ac.template_id
       JOIN process_instances pi ON pi.id = ac.process_version_id
       JOIN users u ON u.id = a.applicant_id
       JOIN departments d ON d.id = a.department_id
       WHERE a.id = $1`,
      [appId],
    );
    const row = rowRes.rows[0];

    const logsRes = await client.query<{
      id: string;
      appId: string;
      version: number;
      stepId: string | null;
      approverId: string;
      approverName: string;
      actorId: string;
      actorName: string;
      action: CustomLogItem["action"];
      status: CustomLogItem["status"];
      opinion: string;
      createdAt: Date;
      handledAt: Date;
    }>(
      `SELECT l.id, l.app_id AS "appId", l.version, l.current_seq_no AS "stepId",
              l.approver_id AS "approverId", ap.full_name AS "approverName",
              l.actor_id AS "actorId", ac.full_name AS "actorName",
              l.action, l.status, l.opinion, l.created_at AS "createdAt", l.handled_at AS "handledAt"
       FROM custom_log l
       JOIN users ap ON ap.id = l.approver_id
       JOIN users ac ON ac.id = l.actor_id
       WHERE l.app_id = $1
       ORDER BY l.created_at ASC, l.id ASC`,
      [appId],
    );

    const attRes = await client.query<{
      id: string;
      appId: string;
      fieldKey: string;
      originalFilename: string;
      mimeType: string;
      sizeBytes: number;
      uploadedBy: string;
      uploadedAt: Date;
    }>(
      `SELECT id, app_id AS "appId", field_key AS "fieldKey",
              original_filename AS "originalFilename", mime_type AS "mimeType",
              size_bytes AS "sizeBytes", uploaded_by AS "uploadedBy", uploaded_at AS "uploadedAt"
       FROM custom_attachment
       WHERE app_id = $1
       ORDER BY uploaded_at ASC, id ASC`,
      [appId],
    );

    const snap = row.routeSnapshot as RouteSnapshot;
    const currentStep =
      snap.steps?.find((s) => s.stepId === row.currentSeqNo) ?? null;

    return {
      id: row.id,
      appNo: row.appNo,
      title: row.title,
      status: row.status,
      version: row.version,
      applicantId: row.applicantId,
      applicantName: row.applicantName,
      departmentId: row.departmentId,
      departmentName: row.departmentName,
      templateId: row.templateId,
      templateName: row.templateName,
      processVersionId: row.processVersionId,
      templateVersion: row.templateVersion,
      fieldsSchema: row.fieldsSchema ?? [],
      stepsSchema: row.stepsSchema ?? [],
      fieldValues: row.fieldValues ?? {},
      currentSeqNo: row.currentSeqNo,
      currentStep,
      resubmittedFromId: row.resubmittedFromId,
      routeSnapshot: snap,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      logs: logsRes.rows.map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
        handledAt: l.handledAt.toISOString(),
      })),
      attachments: attRes.rows.map((a) => ({
        ...a,
        uploadedAt: a.uploadedAt.toISOString(),
      })),
      permissions: {
        canEdit: row.status === "draft" && row.applicantId === actor.id,
        canSubmit: row.status === "draft" && row.applicantId === actor.id,
        canApprove:
          row.status === "pending" &&
          currentStep !== null &&
          currentStep.approverId === actor.id &&
          row.applicantId !== actor.id,
        canWithdraw: row.status === "pending" && row.applicantId === actor.id,
        canResubmit:
          (row.status === "rejected" || row.status === "withdrawn") &&
          row.applicantId === actor.id,
      },
    };
  });
}

// 9. Attachment operations (list / upload / download / delete)
export async function listCustomAttachments(
  token: string | undefined,
  appId: string,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    await ensureCustomAccess(client, appId, actor.id);
    const rows = await client.query<{
      id: string;
      appId: string;
      fieldKey: string;
      originalFilename: string;
      mimeType: string;
      sizeBytes: number;
      uploadedBy: string;
      uploadedAt: Date;
    }>(
      `SELECT id, app_id AS "appId", field_key AS "fieldKey",
              original_filename AS "originalFilename", mime_type AS "mimeType",
              size_bytes AS "sizeBytes", uploaded_by AS "uploadedBy", uploaded_at AS "uploadedAt"
       FROM custom_attachment
       WHERE app_id = $1
       ORDER BY uploaded_at ASC, id ASC`,
      [appId],
    );
    return rows.rows.map((r) => ({
      ...r,
      uploadedAt: r.uploadedAt.toISOString(),
    }));
  });
}

export async function uploadCustomAttachment(
  token: string | undefined,
  appId: string,
  fieldKey: string,
  file: File,
  version: number,
) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const validated = await validateAttachment(bytes, file.name, file.type);
  const storageKey = randomUUID();

  try {
    return await transaction(async (client) => {
      const actor = await requireBusinessActor(token, client);
      await lockAttachmentStorage(client);

      const appRes = await client.query<{
        applicantId: string;
        status: string;
        version: number;
      }>(
        `SELECT a.applicant_id AS "applicantId", a.status, a.version
         FROM applications a
         JOIN approval_custom ac ON ac.app_id = a.id
         WHERE a.id = $1 AND a.type = 'custom'
         FOR UPDATE OF a, ac`,
        [appId],
      );
      const app = appRes.rows[0];
      if (!app) throw new ApiError(404, "NOT_FOUND", "申请不存在");
      if (app.applicantId !== actor.id)
        throw new ApiError(403, "FORBIDDEN", "仅本人可上传附件");
      if (app.status !== "draft")
        throw new ApiError(409, "INVALID_STATUS", "提交后不允许修改附件");
      if (app.version !== version)
        throw new ApiError(
          409,
          "VERSION_CONFLICT",
          "申请版本已更新，请刷新后重试",
        );

      const quotaRes = await client.query<{
        count: number;
        totalBytes: number;
      }>(
        `SELECT count(*)::int AS count, COALESCE(sum(size_bytes), 0)::int AS "totalBytes"
         FROM custom_attachment
         WHERE app_id = $1`,
        [appId],
      );
      const quota = quotaRes.rows[0];
      if (quota.count >= maxAttachments) {
        throw new ApiError(
          400,
          "TOO_MANY_ATTACHMENTS",
          `每份申请最多上传 ${maxAttachments} 个附件`,
        );
      }
      if (
        quota.totalBytes + validated.sizeBytes >
        maxApplicationAttachmentBytes
      ) {
        throw new ApiError(
          413,
          "TOTAL_ATTACHMENTS_TOO_LARGE",
          "单份申请附件总大小不能超过 50 MiB",
        );
      }

      await writeAttachmentObject(storageKey, validated.bytes);

      const nextVersion = app.version + 1;
      await client.query(
        "UPDATE applications SET version = $1, updated_at = now() WHERE id = $2",
        [nextVersion, appId],
      );

      const insRes = await client.query<{ id: string; uploadedAt: Date }>(
        `INSERT INTO custom_attachment (
           app_id, field_key, original_filename, file_path, mime_type, size_bytes, uploaded_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, uploaded_at AS "uploadedAt"`,
        [
          appId,
          fieldKey,
          validated.originalName,
          storageKey,
          validated.mimeType,
          validated.sizeBytes,
          actor.id,
        ],
      );

      return {
        attachment: {
          id: insRes.rows[0].id,
          appId,
          fieldKey,
          originalFilename: validated.originalName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          uploadedBy: actor.id,
          uploadedAt: insRes.rows[0].uploadedAt.toISOString(),
        },
        version: nextVersion,
      };
    });
  } catch (error) {
    await tryCollectAttachmentGarbage();
    throw error;
  }
}

export async function getCustomAttachmentFile(
  token: string | undefined,
  appId: string,
  attachmentId: string,
) {
  return transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    await lockAttachmentStorage(client);
    await ensureCustomAccess(client, appId, actor.id);

    const res = await client.query<{
      id: string;
      appId: string;
      originalFilename: string;
      filePath: string;
      mimeType: Attachment["mimeType"];
      sizeBytes: number;
      uploadedBy: string;
      uploadedAt: Date;
    }>(
      `SELECT id, app_id AS "appId", original_filename AS "originalFilename",
              file_path AS "filePath", mime_type AS "mimeType",
              size_bytes AS "sizeBytes", uploaded_by AS "uploadedBy", uploaded_at AS "uploadedAt"
       FROM custom_attachment
       WHERE id = $1 AND app_id = $2`,
      [attachmentId, appId],
    );
    if (!res.rows[0]) {
      throw new ApiError(404, "NOT_FOUND", "附件不存在");
    }
    const record = res.rows[0];

    const root = await attachmentRoot();
    const fullPath = join(root, `${record.filePath}.blob`);
    let bytes: Buffer;
    try {
      const handle = await open(
        fullPath,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        bytes = await handle.readFile();
      } finally {
        await handle.close();
      }
    } catch {
      throw new ApiError(
        409,
        "ATTACHMENT_UNAVAILABLE",
        "附件原文件缺失或不可读",
      );
    }

    const attachment: Attachment = {
      id: record.id,
      appId: record.appId,
      uploaderId: record.uploadedBy,
      originalName: record.originalFilename,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      sha256: "",
      createdAt: record.uploadedAt.toISOString(),
    };

    return { attachment, bytes };
  });
}

export async function deleteCustomAttachment(
  token: string | undefined,
  appId: string,
  attachmentId: string,
  version: number,
) {
  const result = await transaction(async (client) => {
    const actor = await requireBusinessActor(token, client);
    await lockAttachmentStorage(client);

    const appRes = await client.query<{
      applicantId: string;
      status: string;
      version: number;
    }>(
      `SELECT a.applicant_id AS "applicantId", a.status, a.version
       FROM applications a
       JOIN approval_custom ac ON ac.app_id = a.id
       WHERE a.id = $1 AND a.type = 'custom'
       FOR UPDATE OF a, ac`,
      [appId],
    );
    const app = appRes.rows[0];
    if (!app) throw new ApiError(404, "NOT_FOUND", "申请不存在");
    if (app.applicantId !== actor.id)
      throw new ApiError(403, "FORBIDDEN", "仅本人可删除附件");
    if (app.status !== "draft")
      throw new ApiError(409, "INVALID_STATUS", "提交后不允许删除附件");
    if (app.version !== version)
      throw new ApiError(
        409,
        "VERSION_CONFLICT",
        "申请版本已更新，请刷新后重试",
      );

    const delRes = await client.query(
      "DELETE FROM custom_attachment WHERE id = $1 AND app_id = $2 RETURNING id",
      [attachmentId, appId],
    );
    if (!delRes.rowCount) {
      throw new ApiError(404, "NOT_FOUND", "附件不存在");
    }

    const nextVersion = app.version + 1;
    await client.query(
      "UPDATE applications SET version = $1, updated_at = now() WHERE id = $2",
      [nextVersion, appId],
    );

    return { id: attachmentId, version: nextVersion };
  });

  await tryCollectAttachmentGarbage();
  return result;
}
