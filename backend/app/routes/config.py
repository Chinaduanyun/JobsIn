from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.database import get_session
from app.models import SystemConfig
from app.local_auth import workspace_access
from app.services import ai_service

router = APIRouter()

DEFAULTS = {
    **ai_service.AI_DEFAULTS,
    'ai_concurrency': '1',
    'daily_apply_limit': '100',
    'today_applied': '0',
    'scrape_page_delay': '3-8',
    'scrape_detail_delay': '1-3',
    'apply_delay': '5-15',
}


async def _rows(session):
    result = await session.execute(select(SystemConfig))
    return {r.key: r.value for r in result.scalars()}


@router.get('')
async def get_config(session: AsyncSession = Depends(get_session)):
    rows = await _rows(session)
    result = {k: rows.get(k, v) for k, v in DEFAULTS.items()}
    result.update(ai_service.effective_ai_config(rows))
    result['ai_key_configured'] = 'true' if result['ai_api_key'] else 'false'
    result['ai_api_key'] = ''
    return result


def _draft(rows, data):
    old = ai_service.effective_ai_config(rows)
    changes = {}
    for key in ai_service.AI_DEFAULTS.keys() & data.keys():
        value = data[key]
        if not isinstance(value, (str, int, float)) or isinstance(value, bool):
            raise HTTPException(422, 'AI 配置格式错误')
        changes[key] = str(value).strip()
    key = changes.pop('ai_api_key', '')
    cfg = {**old, **changes}
    cfg['ai_base_url'] = cfg['ai_base_url'].rstrip('/')
    if 'ai_provider' not in changes and cfg['ai_base_url'] != old['ai_base_url']:
        # Older clients only submitted the URL and model.
        cfg['ai_provider'] = next((p for p, (url, _) in ai_service.PROVIDERS.items()
                                   if url == cfg['ai_base_url']), 'custom')
    destination_changed = any(cfg[k] != old[k] for k in ('ai_provider', 'ai_base_url'))
    if old['ai_api_key'] and destination_changed and (not key or key == old['ai_api_key']):
        raise HTTPException(422, '更换服务商或接口地址后，请输入新的 API Key')
    cfg['ai_api_key'] = key or old['ai_api_key']
    try:
        ai_service.validate_ai_config(cfg)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return cfg


@router.put('', dependencies=[Depends(workspace_access)])
async def update_config(data: dict, session: AsyncSession = Depends(get_session)):
    # Serialize the destination check and write, including partial legacy PUTs.
    await session.execute(text('BEGIN IMMEDIATE'))
    values = {k: str(v) for k, v in data.items() if k in DEFAULTS}
    if data.keys() & ai_service.AI_DEFAULTS.keys():
        values.update(_draft(await _rows(session), data))
    for key, value in values.items():
        existing = await session.get(SystemConfig, key)
        if existing:
            existing.value = value
        else:
            session.add(SystemConfig(key=key, value=value))
    await session.commit()
    return await get_config(session)


@router.post('/test', dependencies=[Depends(workspace_access)])
async def test_connection(data: dict, session: AsyncSession = Depends(get_session)):
    cfg = _draft(await _rows(session), data)
    await session.close()
    try:
        await ai_service.request_chat(cfg, 'Reply OK', probe=True)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {'ok': True}
