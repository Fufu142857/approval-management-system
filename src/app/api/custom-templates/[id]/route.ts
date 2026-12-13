// Code by Hand

import { z } from "zod";
import {
  getTemplateDetail,
  toggleTemplate,
  toggleTemplateSchema,
  updateTemplate,
  updateTemplateSchema,
} from "@/server/custom-templates";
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
    return data(await getTemplateDetail(requestToken(request), id));
  });
}

export async function PUT(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const body = await jsonBody(request, updateTemplateSchema, 65536);
    return data(await updateTemplate(requestToken(request), id, body));
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const body = await jsonBody(request, toggleTemplateSchema);
    return data(await toggleTemplate(requestToken(request), id, body));
  });
}
