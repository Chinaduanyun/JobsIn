from fastapi import APIRouter, HTTPException

from app.services.browser import boss_browser

router = APIRouter()


@router.post("/open-login")
async def open_login():
    """在执行扩展所在的 Chrome 中打开登录页。"""
    try:
        url = await boss_browser.open_login_page()
        return {"message": "已打开 Chrome，请在浏览器中完成登录", "url": url}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/confirm-login")
async def confirm_login():
    """确认扩展所在浏览器的登录状态，不关闭浏览器。"""
    success = await boss_browser.confirm_login()
    if success:
        return {"message": "登录成功，可开始采集", **boss_browser.get_status()}
    raise HTTPException(status_code=400, detail="登录验证失败，请确认已在浏览器中完成登录后再点击此按钮")


@router.post("/refresh-cookies")
async def refresh_cookies():
    """重新从 Chrome profile 导出 cookies（不需要重新登录）"""
    success = await boss_browser.refresh_cookies()
    if success:
        return {"message": "登录状态已刷新", **boss_browser.get_status()}
    raise HTTPException(status_code=400, detail="未检测到登录，请在安装扩展的 Chrome 中登录 Boss 直聘")


@router.get("/status")
async def browser_status():
    return boss_browser.get_status()


@router.post("/close")
async def close_browser():
    await boss_browser.close()
    return {"message": "浏览器已关闭"}
