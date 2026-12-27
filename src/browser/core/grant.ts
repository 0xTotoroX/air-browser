// [INPUT] 用户刚才明确启用的功能所需权限
// [OUTPUT] 浏览器确实拥有全部权限时才继续，未确认时给出可恢复错误
// [ROLE] 部分 Chromium 宿主在权限生效后不及时结束请求，用变更通知配合回读
export async function ensureAccess(scope: chrome.permissions.Permissions) {
  if (await chrome.permissions.contains(scope)) return;
  await new Promise<void>((resolve, reject) => {
    let closed = false;
    function finish(error?: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      chrome.permissions.onAdded.removeListener(readBack);
      error ? reject(error) : resolve();
    }
    function readBack() {
      void chrome.permissions
        .contains(scope)
        .then((ok) => {
          if (ok) finish();
        })
        .catch(() => {});
    }
    const timer = setTimeout(() => {
      void chrome.permissions
        .contains(scope)
        .then((ok) => finish(ok ? undefined : Error("未确认所需权限，请检查浏览器授权后重试")))
        .catch(() => finish(Error("无法核对权限")));
    }, 25000);
    chrome.permissions.onAdded.addListener(readBack);
    void chrome.permissions
      .request(scope)
      .then(async (granted) => {
        if (!granted || !(await chrome.permissions.contains(scope)))
          finish(Error("未获得所需权限，开关保持关闭"));
        else finish();
      })
      .catch(() => finish(Error("请在 Air 设置中重新授予权限")));
  });
}
