// Code by Hand

import { z } from "zod";
import {
  customActionSchema,
  deleteCustomDraft,
  getCustomApplicationDetail,
  performCustomAction,
  updateCustomDraft,
  updateCustomDraftSchema,
} from "@/server/custom-applications";
import {
  checkOrigin,
  data,
  endpoint,
  jsonBody,
  requestToken,
} from "@/server/http";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  return endpoint(async () => {
    const id = z.uuid().parse((await context.params).id);
    return data(await getCustomApplicationDetail(requestToken(request), id));
  });
}

export async function PUT(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const body = await jsonBody(request, updateCustomDraftSchema, 65536);
    return data(await updateCustomDraft(requestToken(request), id, body));
  });
}

export async function DELETE(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const url = new URL(request.url);
    const version = z.coerce
      .number()
      .int()
      .min(1)
      .parse(url.searchParams.get("version"));
    return data(await deleteCustomDraft(requestToken(request), id, version));
  });
}

// POST handles submit / approve / reject / withdraw / resubmit
export async function POST(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const body = await jsonBody(request, customActionSchema);
    const result = await performCustomAction(requestToken(request), id, body);
    return data(result, body.action === "resubmit" ? 201 : 200);
  });
}
