// Code by Hand

import { z } from "zod";
import {
  listCustomAttachments,
  uploadCustomAttachment,
} from "@/server/custom-applications";
import { ApiError } from "@/server/errors";
import { checkOrigin, data, endpoint, requestToken } from "@/server/http";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  return endpoint(async () => {
    const id = z.uuid().parse((await context.params).id);
    return data(await listCustomAttachments(requestToken(request), id));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const id = z.uuid().parse((await context.params).id);
    const form = await request.formData();
    const file = form.get("file");
    const version = z.coerce.number().int().min(1).parse(form.get("version"));
    const fieldKey = z
      .string()
      .trim()
      .min(1)
      .max(50)
      .parse(form.get("fieldKey") ?? "attachment");

    if (!(file instanceof File)) {
      throw new ApiError(400, "INVALID_MULTIPART", "文件无效");
    }

    const res = await uploadCustomAttachment(
      requestToken(request),
      id,
      fieldKey,
      file,
      version,
    );
    return data(res, 201);
  });
}
