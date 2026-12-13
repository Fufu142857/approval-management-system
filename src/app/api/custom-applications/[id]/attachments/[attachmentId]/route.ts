// Code by Hand

import { z } from "zod";
import { attachmentContentQuery } from "@/lib/attachments";
import { attachmentResponse } from "@/server/attachment-http";
import {
  deleteCustomAttachment,
  getCustomAttachmentFile,
} from "@/server/custom-applications";
import { checkOrigin, data, endpoint, requestToken } from "@/server/http";

type RouteContext = {
  params: Promise<{ id: string; attachmentId: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  return endpoint(async () => {
    const params = await context.params;
    const id = z.uuid().parse(params.id);
    const attachmentId = z.uuid().parse(params.attachmentId);
    const url = new URL(request.url);
    const query = attachmentContentQuery.parse({
      disposition: url.searchParams.get("disposition") ?? undefined,
    });
    const { attachment, bytes } = await getCustomAttachmentFile(
      requestToken(request),
      id,
      attachmentId,
    );
    return attachmentResponse(attachment, bytes, query.disposition);
  });
}

export async function DELETE(request: Request, context: RouteContext) {
  return endpoint(async () => {
    checkOrigin(request);
    const params = await context.params;
    const id = z.uuid().parse(params.id);
    const attachmentId = z.uuid().parse(params.attachmentId);
    const url = new URL(request.url);
    const version = z.coerce
      .number()
      .int()
      .min(1)
      .parse(url.searchParams.get("version"));
    return data(
      await deleteCustomAttachment(
        requestToken(request),
        id,
        attachmentId,
        version,
      ),
    );
  });
}
