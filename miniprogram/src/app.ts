import { foreground } from "./poll";
App({
  onShow() {
    foreground(true);
  },
  onHide() {
    foreground(false);
  },
});
