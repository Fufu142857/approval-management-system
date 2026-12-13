// Code by Hand

import { z } from "zod";
import type { PoolClient } from "pg";
import { pageSchema } from "../lib/identity";
import { requireAdmin, requireUser } from "./auth";
import { database, transaction } from "./db";
import { ApiError } from "./errors";

// 1. Zod check Schema
export const FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "attachment",
] as const;

export const APPROVER_RULES = [
  "dept_head",
  "specific_user",
  "finance_approver",
  "company_head",
] as const;

export const templateFieldSchema = z.strictObject({
  field_key: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(
      /^[a-zA-Z][a-zA-Z0-9_]*$/,
      "字段标识须以字母开头，仅含字母数字下划线",
    ),
  label: z.string().trim().min(1).max(40),
  field_type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  validation: z
    .strictObject({
      min: z.number().optional(),
      max: z.number().optional(),
      maxLength: z.number().int().min(1).max(2000).optional(),
    })
    .optional(),
  default_value: z.string().max(500).optional(),
});

export const templateStepSchema = z.strictObject({
  seq_no: z.number().int().min(1).max(20),
  name: z.string().trim().min(1).max(40),
  approver_rule: z.enum(APPROVER_RULES),
  approver_user_id: z.uuid().nullable().optional(),
  condition: z.string().trim().max(200).optional(),
});

export const createTemplateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional().default(""),
  applicableDepartmentIds: z.array(z.uuid()).max(50).optional().default([]),
  fieldsSchema: z.array(templateFieldSchema).min(1).max(50),
  stepsSchema: z.array(templateStepSchema).min(1).max(10),
});

export const updateTemplateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(240).optional(),
  applicableDepartmentIds: z.array(z.uuid()).max(50).optional(),
  fieldsSchema: z.array(templateFieldSchema).min(1).max(50).optional(),
  stepsSchema: z.array(templateStepSchema).min(1).max(10).optional(),
  reason: z.string().trim().max(500).optional(),
});

export const toggleTemplateSchema = z.strictObject({
  enabled: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

export const templateListSchema = pageSchema.extend({
  keyword: z.string().trim().max(80).optional(),
  enabled: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  mode: z.enum(["admin", "available"]).optional(),
});

export type TemplateField = z.infer<typeof templateFieldSchema>;
export type TemplateStep = z.infer<typeof templateStepSchema>;

export type TemplateVersionRecord = {
  id: string;
  templateId: string;
  version: number;
  status: "draft" | "published";
  fieldsSchema: TemplateField[];
  stepsSchema: TemplateStep[];
  publishedAt: string | null;
  createdAt: string;
};

export type TemplateSummary = {
  id: string;
  name: string;
  description: string;
  applicableDepartmentIds: string[];
  enabled: boolean;
  currentVersion: number;
  creatorId: string | null;
  createdAt: string;
  updatedAt: string;
  latestVersion: TemplateVersionRecord | null;
};

// 2. Publish validation helpers
async function validateTemplateDefinition(
  client: PoolClient,
  departmentIds: string[],
  fields: TemplateField[],
  steps: TemplateStep[],
) {
  // Check field_key uniqueness & select options
  const fieldKeys = new Set<string>();
  for (const field of fields) {
    if (fieldKeys.has(field.field_key)) {
      throw new ApiError(
        400,
        "DUPLICATE_FIELD_KEY",
        `字段标识重复: ${field.field_key}`,
      );
    }
    fieldKeys.add(field.field_key);
    if (
      field.validation?.min !== undefined &&
      field.validation?.max !== undefined &&
      field.validation.min > field.validation.max
    ) {
      throw new ApiError(
        400,
        "INVALID_FIELD_RULE",
        `字段「${field.label}」的最小值不能大于最大值`,
      );
    }
    if (
      field.field_type === "select" &&
      (!field.options || field.options.length === 0)
    ) {
      throw new ApiError(
        400,
        "MISSING_SELECT_OPTIONS",
        `下拉字段「${field.label}」至少需要一个选项`,
      );
    }
  }

  // Check departments exist and are active
  if (departmentIds.length > 0) {
    const uniqueDeptIds = [...new Set(departmentIds)];
    const deptRows = await client.query<{ id: string }>(
      "SELECT id FROM departments WHERE id = ANY($1::uuid[]) AND active",
      [uniqueDeptIds],
    );
    if (deptRows.rowCount !== uniqueDeptIds.length) {
      throw new ApiError(
        400,
        "INVALID_DEPARTMENT",
        "包含不存在或已停用的适用部门",
      );
    }
  }

  // Check sequential steps & approver rule integrity
  const sortedSteps = [...steps].sort((a, b) => a.seq_no - b.seq_no);
  const seqSet = new Set<number>();
  for (let i = 0; i < sortedSteps.length; i++) {
    const step = sortedSteps[i];
    if (step.condition?.trim()) {
      throw new ApiError(
        400,
        "UNSUPPORTED_CONDITION",
        "当前仅支持无条件顺序审批，请清空节点条件",
      );
    }
    if (seqSet.has(step.seq_no) || step.seq_no !== i + 1) {
      throw new ApiError(
        400,
        "INVALID_STEP_SEQ",
        "审批节点序号必须从 1 开始连续递增",
      );
    }
    seqSet.add(step.seq_no);

    if (step.approver_rule === "specific_user") {
      if (!step.approver_user_id) {
        throw new ApiError(
          400,
          "MISSING_APPROVER",
          `节点「${step.name}」必须指定审批人`,
        );
      }
      const userRes = await client.query<{ id: string }>(
        "SELECT id FROM users WHERE id = $1 AND registration_status = 'active'",
        [step.approver_user_id],
      );
      if (!userRes.rowCount) {
        throw new ApiError(
          400,
          "INVALID_APPROVER",
          `节点「${step.name}」指定的审批人不存在或未激活`,
        );
      }
    }
  }

  return sortedSteps;
}

function mapVersionRow(row: {
  id: string;
  template_id: string;
  version: number;
  status: "draft" | "published";
  process_fields: TemplateField[] | null;
  process_steps: TemplateStep[] | null;
  published_at: Date | null;
  created_at: Date;
}): TemplateVersionRecord {
  return {
    id: row.id,
    templateId: row.template_id,
    version: row.version,
    status: row.status,
    fieldsSchema: row.process_fields ?? [],
    stepsSchema: row.process_steps ?? [],
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

// 3. List templates (admin sees all, employee sees enabled & applicable)
export async function listTemplates(
  token: string | undefined,
  rawQuery: z.infer<typeof templateListSchema>,
) {
  const user = await requireUser(token);
  const isAdmin =
    user.status === "active" && user.roles.includes("system_admin");
  const adminMode = rawQuery.mode === "admin";

  if (adminMode && !isAdmin) {
    throw new ApiError(403, "FORBIDDEN", "需要系统管理员权限");
  }
  if (!adminMode && (user.status !== "active" || !user.departmentId)) {
    throw new ApiError(
      403,
      "ACCOUNT_NOT_ACTIVE",
      "账号经管理员确认后才能查看流程模板",
    );
  }

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (!adminMode) {
    conditions.push("t.enabled = TRUE");
    params.push(user.departmentId);
    conditions.push(
      `(t.department_id IS NULL OR cardinality(t.department_id) = 0 OR $${params.length}::uuid = ANY(t.department_id))`,
    );
  } else if (rawQuery.enabled !== undefined) {
    params.push(rawQuery.enabled);
    conditions.push(`t.enabled = $${params.length}`);
  }

  if (rawQuery.keyword) {
    params.push(`%${rawQuery.keyword}%`);
    conditions.push(
      `(t.name ILIKE $${params.length} OR COALESCE(t.description, '') ILIKE $${params.length})`,
    );
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = (rawQuery.page - 1) * rawQuery.pageSize;

  const countRes = await database().query<{ total: number }>(
    `SELECT count(*)::int AS total FROM process_templates t ${whereClause}`,
    params,
  );

  const listParams = [...params, rawQuery.pageSize, offset];
  const rows = await database().query<{
    id: string;
    name: string;
    description: string | null;
    department_id: string[] | null;
    enabled: boolean;
    current_version: number;
    creator: string | null;
    created_at: Date;
    updated_at: Date;
    v_id: string | null;
    v_version: number | null;
    v_status: "draft" | "published" | null;
    v_fields: TemplateField[] | null;
    v_steps: TemplateStep[] | null;
    v_published_at: Date | null;
    v_created_at: Date | null;
  }>(
    `SELECT t.id, t.name, t.description, t.department_id, t.enabled,
            t.current_version, t.creator, t.created_at, t.updated_at,
            pi.id AS v_id, pi.version AS v_version, pi.status AS v_status,
            pi.process_fields AS v_fields, pi.process_steps AS v_steps,
            pi.published_at AS v_published_at, pi.created_at AS v_created_at
     FROM process_templates t
     LEFT JOIN LATERAL (
       SELECT * FROM process_instances
       WHERE template_id = t.id AND status = 'published'
       ORDER BY version DESC
       LIMIT 1
     ) pi ON TRUE
     ${whereClause}
     ORDER BY t.updated_at DESC, t.id DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );

  const items: TemplateSummary[] = rows.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    applicableDepartmentIds: r.department_id ?? [],
    enabled: r.enabled,
    currentVersion: r.current_version,
    creatorId: r.creator,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    latestVersion:
      r.v_id && r.v_version !== null && r.v_status && r.v_created_at
        ? {
            id: r.v_id,
            templateId: r.id,
            version: r.v_version,
            status: r.v_status,
            fieldsSchema: r.v_fields ?? [],
            stepsSchema: r.v_steps ?? [],
            publishedAt: r.v_published_at
              ? r.v_published_at.toISOString()
              : null,
            createdAt: r.v_created_at.toISOString(),
          }
        : null,
  }));

  return {
    items,
    total: countRes.rows[0]?.total ?? 0,
    page: rawQuery.page,
    pageSize: rawQuery.pageSize,
  };
}

// 4. Get single template detail + version history
export async function getTemplateDetail(token: string | undefined, id: string) {
  const user = await requireUser(token);
  const isAdmin =
    user.status === "active" && user.roles.includes("system_admin");

  const tplRes = await database().query<{
    id: string;
    name: string;
    description: string | null;
    department_id: string[] | null;
    enabled: boolean;
    current_version: number;
    creator: string | null;
    created_at: Date;
    updated_at: Date;
  }>("SELECT * FROM process_templates WHERE id = $1", [id]);

  const tpl = tplRes.rows[0];
  if (!tpl) {
    throw new ApiError(404, "NOT_FOUND", "审批模板不存在");
  }

  if (!isAdmin) {
    const deptAllowed =
      !tpl.department_id ||
      tpl.department_id.length === 0 ||
      (user.departmentId !== null &&
        tpl.department_id.includes(user.departmentId));
    if (!tpl.enabled || !deptAllowed) {
      throw new ApiError(403, "FORBIDDEN", "无权查看该审批模板");
    }
  }

  const verRes = await database().query<{
    id: string;
    template_id: string;
    version: number;
    status: "draft" | "published";
    process_fields: TemplateField[] | null;
    process_steps: TemplateStep[] | null;
    published_at: Date | null;
    created_at: Date;
  }>(
    "SELECT id, template_id, version, status, process_fields, process_steps, published_at, created_at FROM process_instances WHERE template_id = $1 ORDER BY version DESC",
    [id],
  );

  const versions = verRes.rows.map(mapVersionRow);
  return {
    id: tpl.id,
    name: tpl.name,
    description: tpl.description ?? "",
    applicableDepartmentIds: tpl.department_id ?? [],
    enabled: tpl.enabled,
    currentVersion: tpl.current_version,
    creatorId: tpl.creator,
    createdAt: tpl.created_at.toISOString(),
    updatedAt: tpl.updated_at.toISOString(),
    latestVersion: versions[0] ?? null,
    versions,
  };
}

// 5. Create template + publish v1
export async function createTemplate(
  token: string | undefined,
  input: z.infer<typeof createTemplateSchema>,
) {
  return transaction(async (client) => {
    const admin = await requireAdmin(token, client);
    const deptIds = [...new Set(input.applicableDepartmentIds)];
    const sortedSteps = await validateTemplateDefinition(
      client,
      deptIds,
      input.fieldsSchema,
      input.stepsSchema,
    );

    const tplRes = await client.query<{ id: string }>(
      `INSERT INTO process_templates (name, description, department_id, enabled, current_version, creator)
       VALUES ($1, $2, $3::uuid[], TRUE, 1, $4)
       RETURNING id`,
      [input.name, input.description, deptIds, admin.id],
    );
    const templateId = tplRes.rows[0].id;

    const verRes = await client.query<{ id: string }>(
      `INSERT INTO process_instances (template_id, version, status, process_fields, process_steps, applicant_id, published_at)
       VALUES ($1, 1, 'published', $2::jsonb, $3::jsonb, $4, now())
       RETURNING id`,
      [
        templateId,
        JSON.stringify(input.fieldsSchema),
        JSON.stringify(sortedSteps),
        admin.id,
      ],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_id, operation, target_id, before_data, after_data, reason)
       VALUES ($1, 'custom_template.create', $2, NULL, $3::jsonb, $4)`,
      [
        admin.id,
        templateId,
        JSON.stringify({
          name: input.name,
          version: 1,
          versionId: verRes.rows[0].id,
        }),
        "创建并发布自定义审批模板 v1",
      ],
    );

    return { templateId, versionId: verRes.rows[0].id, version: 1 };
  });
}

// 6. Update template -> generate new immutable published version
export async function updateTemplate(
  token: string | undefined,
  id: string,
  input: z.infer<typeof updateTemplateSchema>,
) {
  return transaction(async (client) => {
    const admin = await requireAdmin(token, client);
    const existingRes = await client.query<{
      id: string;
      name: string;
      description: string | null;
      department_id: string[] | null;
      enabled: boolean;
      current_version: number;
    }>("SELECT * FROM process_templates WHERE id = $1 FOR UPDATE", [id]);

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new ApiError(404, "NOT_FOUND", "审批模板不存在");
    }

    const latestRes = await client.query<{
      process_fields: TemplateField[] | null;
      process_steps: TemplateStep[] | null;
    }>(
      "SELECT process_fields, process_steps FROM process_instances WHERE template_id = $1 ORDER BY version DESC LIMIT 1",
      [id],
    );

    const nextName = input.name ?? existing.name;
    const nextDesc = input.description ?? existing.description ?? "";
    const nextDeptIds =
      input.applicableDepartmentIds !== undefined
        ? [...new Set(input.applicableDepartmentIds)]
        : (existing.department_id ?? []);
    const nextFields =
      input.fieldsSchema ?? latestRes.rows[0]?.process_fields ?? [];
    const nextSteps =
      input.stepsSchema ?? latestRes.rows[0]?.process_steps ?? [];

    const sortedSteps = await validateTemplateDefinition(
      client,
      nextDeptIds,
      nextFields,
      nextSteps,
    );

    const nextVersion = existing.current_version + 1;
    await client.query(
      `UPDATE process_templates
       SET name = $1, description = $2, department_id = $3::uuid[],
           current_version = $4, updated_at = now()
       WHERE id = $5`,
      [nextName, nextDesc, nextDeptIds, nextVersion, id],
    );

    // Always insert a brand new version row so existing applications stay bound to old version
    const verRes = await client.query<{ id: string }>(
      `INSERT INTO process_instances (template_id, version, status, process_fields, process_steps, applicant_id, published_at)
       VALUES ($1, $2, 'published', $3::jsonb, $4::jsonb, $5, now())
       RETURNING id`,
      [
        id,
        nextVersion,
        JSON.stringify(nextFields),
        JSON.stringify(sortedSteps),
        admin.id,
      ],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_id, operation, target_id, before_data, after_data, reason)
       VALUES ($1, 'custom_template.update', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        admin.id,
        id,
        JSON.stringify({
          name: existing.name,
          version: existing.current_version,
        }),
        JSON.stringify({
          name: nextName,
          version: nextVersion,
          versionId: verRes.rows[0].id,
        }),
        input.reason || `更新自定义审批模板至 v${nextVersion}`,
      ],
    );

    return {
      templateId: id,
      versionId: verRes.rows[0].id,
      version: nextVersion,
    };
  });
}

// 7. Toggle enabled / disabled
export async function toggleTemplate(
  token: string | undefined,
  id: string,
  input: z.infer<typeof toggleTemplateSchema>,
) {
  return transaction(async (client) => {
    const admin = await requireAdmin(token, client);
    const existingRes = await client.query<{
      id: string;
      name: string;
      enabled: boolean;
    }>(
      "SELECT id, name, enabled FROM process_templates WHERE id = $1 FOR UPDATE",
      [id],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new ApiError(404, "NOT_FOUND", "审批模板不存在");
    }

    await client.query(
      "UPDATE process_templates SET enabled = $1, updated_at = now() WHERE id = $2",
      [input.enabled, id],
    );

    await client.query(
      `INSERT INTO admin_audit_logs (actor_id, operation, target_id, before_data, after_data, reason)
       VALUES ($1, 'custom_template.toggle', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        admin.id,
        id,
        JSON.stringify({ enabled: existing.enabled }),
        JSON.stringify({ enabled: input.enabled }),
        input.reason ||
          (input.enabled ? "启用自定义审批模板" : "停用自定义审批模板"),
      ],
    );

    return { id, enabled: input.enabled };
  });
}

// 8. Helper options for admin template editor (active users & departments)
export async function listTemplateEditorOptions(token: string | undefined) {
  await requireAdmin(token);
  const [depts, users] = await Promise.all([
    database().query<{ id: string; name: string }>(
      "SELECT id, name FROM departments WHERE active ORDER BY name, id",
    ),
    database().query<{
      id: string;
      fullName: string;
      username: string;
      departmentId: string | null;
    }>(
      `SELECT id, full_name AS "fullName", username, department_id AS "departmentId"
       FROM users
       WHERE registration_status = 'active'
       ORDER BY full_name, username`,
    ),
  ]);
  return {
    departments: depts.rows,
    users: users.rows,
  };
}
