// Code by Hand

import {
  createCustomDraft,
  createCustomDraftSchema,
  customListSchema,
  listCustomApplications,
} from "@/server/custom-applications";
import {
  checkOrigin,
  data,
  endpoint,
  jsonBody,
  requestToken,
} from "@/server/http";

export async function GET(request: Request) {
  return endpoint(async () => {
    const url = new URL(request.url);
    const query = customListSchema.parse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
      scope: url.searchParams.get("scope") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      keyword: url.searchParams.get("keyword") ?? undefined,
    });
    return data(await listCustomApplications(requestToken(request), query));
  });
}

export async function POST(request: Request) {
  return endpoint(async () => {
    checkOrigin(request);
    const body = await jsonBody(request, createCustomDraftSchema, 65536);
    return data(await createCustomDraft(requestToken(request), body), 201);
  });
}
