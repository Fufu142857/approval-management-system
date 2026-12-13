import type { UserIdentity } from "../../src/lib/identity";
import { apiRoot } from "./config";

type Login = { token: string; user: UserIdentity };
let session: Login | undefined;
export function user() {
  return session?.user;
}

function clearSession() {
  session = undefined;
  wx.reLaunch({ url: "/pages/login" });
}
export function active() {
  if (!session) {
    clearSession();
    return false;
  }
  return session.user.status === "active";
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : "操作失败，请稍后重试";
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

function check(status: number, source: Login | undefined) {
  if (source !== session) throw new Error("登录状态已变更");
  if (status === 401 && source) clearSession();
}
function decode<T>(status: number, raw: unknown, source: Login | undefined): T {
  check(status, source);
  let body;
  try {
    body = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new RequestError("无法确认服务返回的结果", 0, "INVALID_RESPONSE");
  }
  if (status >= 200 && status < 300 && body?.data !== undefined)
    return body.data;
  const error = body?.error;
  const fields = error?.fieldErrors as Record<string, string[]> | undefined;
  throw new RequestError(
    (fields && Object.values(fields)[0]?.[0]) ||
      error?.message ||
      "服务暂不可用",
    status,
    error?.code || "",
  );
}
const network = () =>
  new RequestError("连接失败，请检查网络及服务地址", 0, "NETWORK");
export function api<T>(
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
  data?: object,
): Promise<T> {
  const source = session;
  if (!source && path !== "auth/login")
    return Promise.reject(new Error("请先登录"));
  return new Promise((resolve, reject) => {
    wx.request({
      url: apiRoot + "/" + path,
      method,
      data,
      timeout: 15000,
      header: {
        "Content-Type": "application/json",
        ...(source ? { Authorization: "Bearer " + source.token } : {}),
      },
      success(res) {
        try {
          resolve(decode<T>(res.statusCode, res.data, source));
        } catch (e) {
          reject(e);
        }
      },
      fail() {
        reject(network());
      },
    });
  });
}
export async function login(username: string, password: string) {
  session = await api<Login>("auth/login", "POST", {
    username: username.trim(),
    password,
    client: "mobile",
  });
}
export async function logout() {
  const source = session;
  try {
    await api("auth/logout", "POST");
  } catch {
    wx.showToast({ title: "已退出本机，请检查网络", icon: "none" });
  } finally {
    if (source === session) clearSession();
  }
}

export function upload<T>(
  path: string,
  filePath: string,
  formData: Record<string, string>,
): Promise<T> {
  const source = session;
  if (!source) return Promise.reject(new Error("请先登录"));
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: apiRoot + "/" + path,
      filePath,
      name: "file",
      formData,
      header: { Authorization: "Bearer " + source.token },
      success(res) {
        try {
          resolve(decode<T>(res.statusCode, res.data, source));
        } catch (e) {
          reject(e);
        }
      },
      fail() {
        reject(network());
      },
    });
  });
}
export async function download(path: string) {
  const source = session;
  if (!source) throw new Error("请先登录");
  const res =
    await new Promise<WechatMiniprogram.DownloadFileSuccessCallbackResult>(
      (resolve, reject) => {
        wx.downloadFile({
          url: apiRoot + "/" + path,
          header: { Authorization: "Bearer " + source.token },
          success: resolve,
          fail: reject,
        });
      },
    );
  check(res.statusCode, source);
  if (res.statusCode !== 200) throw new Error("无法读取附件");
  return res.tempFilePath;
}
export async function preview(path: string, pdf: boolean) {
  try {
    const filePath = await download(path);
    if (pdf) await wx.openDocument({ filePath, fileType: "pdf" });
    else await wx.previewImage({ urls: [filePath] });
  } catch {
    wx.showToast({ title: "无法打开附件，请重试", icon: "none" });
  }
}
