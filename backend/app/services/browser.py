"""Login uses the same Chrome extension/profile as collection and delivery.

Authentication is session state, not inferred from a stale exported cookie file.
The extension reports only whether its profile has a Boss authentication cookie;
actual page extraction still verifies login/security redirects.
"""
from app.services.extension_bridge import extension_bridge

BASE_URL = "https://www.zhipin.com"
LOGIN_URL = f"{BASE_URL}/web/user/"


class BossBrowser:
    def __init__(self):
        self._mode = "idle"

    @property
    def logged_in(self) -> bool:
        return extension_bridge.logged_in

    async def open_login_page(self) -> str:
        if not extension_bridge.connected:
            raise RuntimeError("请先在要使用的 Chrome 中安装并启用 JobsIn 助手扩展")
        result = await extension_bridge.send_command("open_login", timeout=20)
        if not result.get("success"):
            raise RuntimeError(result.get("error") or "打开登录页失败")
        self._mode = "login"
        return LOGIN_URL

    async def confirm_login(self) -> bool:
        if self.logged_in:
            self._mode = "idle"
        return self.logged_in

    async def refresh_cookies(self) -> bool:
        # Retained API for existing clients; no cookie export or browser restart.
        return await self.confirm_login()

    async def close(self) -> None:
        # Never close the user's Chrome or unrelated tabs.
        self._mode = "idle"

    def get_status(self) -> dict:
        return {
            "launched": extension_bridge.connected,
            "security_check": extension_bridge.get_status()['security_check'],
            "logged_in": self.logged_in,
            "headless": False,
            "mode": "idle" if self.logged_in else self._mode,
            "cookies_count": 0,
        }


boss_browser = BossBrowser()
