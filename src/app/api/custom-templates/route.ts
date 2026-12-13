// Code by Hand

import {
  createTemplate,
  createTemplateSchema,
  listTemplateEditorOptions,
  listTemplates,
  templateListSchema,
} from "@/server/custom-templates";
import {
  checkOrigin,
  data,
  endpoint,
  jsonBody,
  requestToken,
} from "@/server/http";

export async function GET(request: Request) {
  return endpoint(async () => {
    const token = requestToken(request);
    const url = new URL(request.url);
    if (url.searchParams.get("options") === "1") {
      return data(await listTemplateEditorOptions(token));
    }
    const query = templateListSchema.parse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
      keyword: url.searchParams.get("keyword") ?? undefined,
      enabled: url.searchParams.get("enabled") ?? undefined,
      mode: url.searchParams.get("mode") ?? undefined,
    });
    return data(await listTemplates(token, query));
  });
}

export async function POST(request: Request) {
  return endpoint(async () => {
    checkOrigin(request);
    const token = requestToken(request);
    const body = await jsonBody(request, createTemplateSchema, 65536);
    return data(await createTemplate(token, body), 201);
  });
}
