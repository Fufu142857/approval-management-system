import { message, RequestError } from "./api";

type DraftPage = {
  data: { busy: boolean; blocked: boolean };
  setData(patch: { busy?: boolean; blocked?: boolean; error?: string }): void;
};

export async function write(this: DraftPage, action: () => Promise<void>) {
  if (this.data.busy || this.data.blocked) return;
  this.setData({ busy: true, error: "" });
  try {
    await action();
  } catch (e) {
    if (String((e as { errMsg?: string })?.errMsg).includes("cancel")) return;
    const blocked =
      e instanceof RequestError &&
      (e.status === 0 ||
        e.status >= 500 ||
        ["VERSION_CONFLICT", "NOT_DRAFT"].includes(e.code));
    const error = blocked
      ? "写入结果待核对，请从「我的」重新打开申请。"
      : message(e);
    this.setData({ blocked, error });
    wx.showModal({ title: "操作未完成", content: error, showCancel: false });
  } finally {
    this.setData({ busy: false });
  }
}

export async function chooseFile() {
  const choice = await wx.showActionSheet({
    itemList: ["拍照", "从相册选择", "从微信聊天选择图片或 PDF"],
  });
  if (choice.tapIndex === 2) {
    const result = await wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["pdf", "png", "jpg", "jpeg"],
    });
    return result.tempFiles[0].path;
  }
  const result = await wx.chooseMedia({
    count: 1,
    mediaType: ["image"],
    sourceType: [choice.tapIndex === 0 ? "camera" : "album"],
    sizeType: ["compressed"],
  });
  return result.tempFiles[0].tempFilePath;
}
