import { active } from "../api";
import { watch } from "../poll";
import { refreshBadges } from "../ui";
Page({
  data: { ready: false },
  stop: () => {},
  onShow() {
    this.setData({ ready: active() });
    if (this.data.ready) this.stop = watch(refreshBadges);
  },
  onHide() {
    this.stop();
  },
  onUnload() {
    this.stop();
  },
});
