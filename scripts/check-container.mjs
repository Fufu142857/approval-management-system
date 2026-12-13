// Run inside the disposable Compose web service, once before and once after recreation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import sharp from "sharp";

const base = "http://127.0.0.1:3000/api/";
let token;
async function request(path, body) {
  const form = body instanceof FormData;
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(!form ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  assert(res.ok, path + " returned " + res.status);
  return res;
}
async function api(path, body) {
  return (await (await request(path, body)).json()).data;
}
const langs = execFileSync("tesseract", ["--list-langs"], {
  encoding: "utf8",
}).split(/\s+/);
assert(langs.includes("chi_sim") && langs.includes("eng"));
token = (
  await api("auth/login", {
    username: "admin",
    password: process.env.ADMIN_INITIAL_PASSWORD,
    client: "mobile",
  })
).token;
assert(token);
const root = "reimbursement-drafts/";
const saved = process.argv[2];
if (!saved) {
  const draft = await api("reimbursement-drafts", {
    title: "容器重建验证",
    items: [{ amount: "1.23" }],
  });
  const png = await sharp(
    Buffer.from(
      '<svg width="680" height="140" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><text x="36" y="85" font-family="DejaVu Sans" font-size="48">Total: 256.00</text></svg>',
    ),
  )
    .png()
    .toBuffer();
  const body = new FormData();
  body.set("version", String(draft.version));
  body.set("file", new Blob([png], { type: "image/png" }), "test.png");
  const { attachment, version } = await api(
    root + draft.id + "/items/" + draft.items[0].id + "/attachments",
    body,
  );
  const scan = await api(
    root + draft.id + "/attachments/" + attachment.id + "/ocr",
    { version },
  );
  assert.equal(scan.candidates.amount, "256.00");
  console.log(
    [
      draft.id,
      attachment.id,
      createHash("sha256").update(png).digest("hex"),
    ].join(":"),
  );
} else {
  const [id, fileId, hash] = saved.split(":");
  const draft = await api(root + id);
  assert.equal(draft.title, "容器重建验证");
  assert.equal(draft.totalAmount, "1.23");
  const file = await request(root + id + "/attachments/" + fileId + "/content");
  assert.equal(
    createHash("sha256")
      .update(Buffer.from(await file.arrayBuffer()))
      .digest("hex"),
    hash,
  );
  console.log(
    "Verified login, migrations, OCR, draft and attachment bytes after container recreation.",
  );
}
