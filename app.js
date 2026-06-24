App({
  onLaunch() {
    if (wx.cloud) {
      wx.cloud.init({
        env: 'demo-1-d8gc4zteg71bb4f54',
        traceUser: true,
      });
    }
  },
  globalData: {},
});
