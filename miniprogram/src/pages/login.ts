import { login, message } from "../api";
Page({
  data: { busy: false, error: "" },
  async submit(e: WechatMiniprogram.FormSubmit) {
    if (this.data.busy) return;
    const { username, password } = e.detail.value;
    if (!username.trim() || !password)
      return this.setData({ error: "请输入用户名和密码" });
    this.setData({ busy: true, error: "" });
    try {
      await login(username, password);
      wx.reLaunch({ url: "/pages/home" });
    } catch (error) {
      this.setData({ error: message(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
