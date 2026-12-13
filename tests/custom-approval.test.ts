// Code by Hand

import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { tokenHash } from "../src/server/auth";
import {
  createCustomDraft,
  getCustomApplicationDetail,
  performCustomAction,
} from "../src/server/custom-applications";
import { createTemplate, updateTemplate } from "../src/server/custom-templates";
import { closeDatabase, database } from "../src/server/db";
import { ApiError } from "../src/server/errors";
import { migrate } from "../src/server/migrate";
import { seedOrganization } from "../src/server/seed";

let deptId: string;
let adminToken: string;
let applicantId: string;
let applicantToken: string;
let approver1Id: string;
let approver1Token: string;
let approver2Id: string;
let approver2Token: string;
let outsiderToken: string;

async function createSession(userId: string) {
  const token = randomBytes(32).toString("hex");
  await database().query(
    "INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
    [tokenHash(token), userId],
  );
  return token;
}

async function createUser(username: string, roles: string[]) {
  const res = await database().query<{ id: string }>(
    `INSERT INTO users(username, full_name, email, password_hash, requested_department_id, department_id, registration_status)
     SELECT $1::text, $1::text, $1::text || '@example.invalid', password_hash, $2, $2, 'active'
     FROM users WHERE username = 'admin'
     RETURNING id`,
    [username, deptId],
  );
  const id = res.rows[0].id;
  for (const role of roles) {
    await database().query(
      "INSERT INTO user_roles(user_id, role_code) VALUES ($1, $2)",
      [id, role],
    );
  }
  return { id, token: await createSession(id) };
}

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith("_test")) {
    throw new Error("Dedicated _test database required");
  }
  process.env.DATABASE_URL = url;
  process.env.APP_ORIGIN = "http://localhost:3000";
  await migrate();
});

beforeEach(async () => {
  await database().query(
    "TRUNCATE admin_audit_logs, sessions, user_roles, users, departments, auth_rate_limits CASCADE",
  );
  await seedOrganization("Custom-test-password");

  const admin = (
    await database().query<{ id: string; department_id: string }>(
      "SELECT id, department_id FROM users WHERE username = 'admin'",
    )
  ).rows[0];
  deptId = admin.department_id;
  adminToken = await createSession(admin.id);

  const u1 = await createUser("custom_emp", ["employee"]);
  applicantId = u1.id;
  applicantToken = u1.token;

  const u2 = await createUser("custom_head", ["employee", "department_head"]);
  approver1Id = u2.id;
  approver1Token = u2.token;

  const u3 = await createUser("custom_fin", ["employee", "finance_approver"]);
  approver2Id = u3.id;
  approver2Token = u3.token;

  const u4 = await createUser("custom_other", ["employee"]);
  outsiderToken = u4.token;
});

afterAll(async () => {
  await closeDatabase();
});

// 1. Template version isolation: updating template does not mutate old applications
test("template update creates new version and isolates existing application", async () => {
  const created = await createTemplate(adminToken, {
    name: "用印申请",
    description: "测试版本隔离",
    applicableDepartmentIds: [deptId],
    fieldsSchema: [
      {
        field_key: "seal_type",
        label: "印章类型",
        field_type: "text",
        required: true,
      },
    ],
    stepsSchema: [{ seq_no: 1, name: "部门审批", approver_rule: "dept_head" }],
  });

  const draft = await createCustomDraft(applicantToken, {
    templateId: created.templateId,
    title: "合同用印",
    fieldValues: { seal_type: "公章" },
  });

  // Update template to v2 with an extra required field
  const updated = await updateTemplate(adminToken, created.templateId, {
    fieldsSchema: [
      {
        field_key: "seal_type",
        label: "印章类型",
        field_type: "text",
        required: true,
      },
      {
        field_key: "extra_v2",
        label: "新增字段",
        field_type: "text",
        required: true,
      },
    ],
    stepsSchema: [
      { seq_no: 1, name: "部门审批", approver_rule: "dept_head" },
      { seq_no: 2, name: "财务复核", approver_rule: "finance_approver" },
    ],
  });
  expect(updated.version).toBe(2);

  // Old draft bound to v1 still submits cleanly without extra_v2
  const submitted = await performCustomAction(applicantToken, draft.id, {
    action: "submit",
    version: draft.version,
    opinion: "",
  });
  expect(submitted.status).toBe("pending");

  const detail = await getCustomApplicationDetail(applicantToken, draft.id);
  expect(detail.templateVersion).toBe(1);
  expect(detail.fieldsSchema).toHaveLength(1);
  expect(detail.routeSnapshot.steps).toHaveLength(1);
});

// 2. Self-approval rejection
test("rejects submission when resolved approver is applicant itself", async () => {
  const created = await createTemplate(adminToken, {
    name: "指定人自审拦截测试",
    description: "",
    applicableDepartmentIds: [],
    fieldsSchema: [
      {
        field_key: "reason",
        label: "说明",
        field_type: "text",
        required: true,
      },
    ],
    stepsSchema: [
      {
        seq_no: 1,
        name: "指定审批",
        approver_rule: "specific_user",
        approver_user_id: applicantId,
      },
    ],
  });

  const draft = await createCustomDraft(applicantToken, {
    templateId: created.templateId,
    title: "尝试自审",
    fieldValues: { reason: "测试" },
  });

  await expect(
    performCustomAction(applicantToken, draft.id, {
      action: "submit",
      version: draft.version,
      opinion: "",
    }),
  ).rejects.toMatchObject({
    status: 400,
    code: "SELF_APPROVAL_FORBIDDEN",
  } satisfies Partial<ApiError>);
});

// 3. Unauthorized approval & future-step approval rejection
test("blocks outsider and future-step approver from approving", async () => {
  const created = await createTemplate(adminToken, {
    name: "两级顺序审批",
    description: "",
    applicableDepartmentIds: [],
    fieldsSchema: [
      { field_key: "item", label: "事项", field_type: "text", required: true },
    ],
    stepsSchema: [
      {
        seq_no: 1,
        name: "一级审批",
        approver_rule: "specific_user",
        approver_user_id: approver1Id,
      },
      {
        seq_no: 2,
        name: "二级审批",
        approver_rule: "specific_user",
        approver_user_id: approver2Id,
      },
    ],
  });

  const draft = await createCustomDraft(applicantToken, {
    templateId: created.templateId,
    title: "顺序审批单",
    fieldValues: { item: "设备申请" },
  });
  const sub = await performCustomAction(applicantToken, draft.id, {
    action: "submit",
    version: draft.version,
    opinion: "",
  });

  // Outsider cannot approve
  await expect(
    performCustomAction(outsiderToken, draft.id, {
      action: "approve",
      version: sub.version,
      opinion: "越权同意",
    }),
  ).rejects.toMatchObject({ status: 403 });

  // Future step approver2 cannot approve before step 1 completes
  await expect(
    performCustomAction(approver2Token, draft.id, {
      action: "approve",
      version: sub.version,
      opinion: "抢先同意",
    }),
  ).rejects.toMatchObject({ status: 403 });

  // Step 1 approves -> Step 2 approves -> approved
  const step1Res = await performCustomAction(approver1Token, draft.id, {
    action: "approve",
    version: sub.version,
    opinion: "同意",
  });
  expect(step1Res.status).toBe("pending");

  const step2Res = await performCustomAction(approver2Token, draft.id, {
    action: "approve",
    version: step1Res.version,
    opinion: "同意",
  });
  expect(step2Res.status).toBe("approved");
});

// 4. Concurrent duplicate approval prevention
test("concurrent approve requests succeed at most once", async () => {
  const created = await createTemplate(adminToken, {
    name: "并发防重测试",
    description: "",
    applicableDepartmentIds: [],
    fieldsSchema: [
      { field_key: "note", label: "备注", field_type: "text", required: true },
    ],
    stepsSchema: [
      {
        seq_no: 1,
        name: "单步审批",
        approver_rule: "specific_user",
        approver_user_id: approver1Id,
      },
    ],
  });

  const draft = await createCustomDraft(applicantToken, {
    templateId: created.templateId,
    title: "并发单",
    fieldValues: { note: "并发测试" },
  });
  const sub = await performCustomAction(applicantToken, draft.id, {
    action: "submit",
    version: draft.version,
    opinion: "",
  });

  const results = await Promise.allSettled([
    performCustomAction(approver1Token, draft.id, {
      action: "approve",
      version: sub.version,
      opinion: "并发1",
    }),
    performCustomAction(approver1Token, draft.id, {
      action: "approve",
      version: sub.version,
      opinion: "并发2",
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
});
