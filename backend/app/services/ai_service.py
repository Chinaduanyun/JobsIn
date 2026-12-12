from __future__ import annotations

"""AI 服务: 岗位匹配分析 + 沟通文案生成"""

import json
import logging
import math

import httpx
from sqlmodel import select

from app.database import async_session
from app.models import SystemConfig, Job, Resume, JobAnalysis

logger = logging.getLogger(__name__)

ANALYZE_PROMPT = """\
你是一位资深的职业顾问。请根据以下岗位描述和求职者简历，做一个匹配度分析。

## 岗位信息
- 职位: {title}
- 公司: {company}
- 城市: {city}
- 薪资: {salary}
- 经验要求: {experience}
- 学历要求: {education}
- 标签: {tags}

## 岗位描述
{description}

## 求职者简历
{resume}

请严格按以下 JSON 格式返回（不要包含其他文字）：
{{
  "overall_score": 0.0到1.0之间的总体匹配度,
  "scores": {{
    "skill": 0.0到1.0,
    "experience": 0.0到1.0,
    "education": 0.0到1.0,
    "salary": 0.0到1.0
  }},
  "suggestion": "给求职者的简历优化建议，针对这个岗位，100字以内"
}}
"""

GREETING_SYSTEM_PROMPT = """\
你是一位真实求职者，要在 Boss直聘 上给招聘方发送第一条消息。

目标：
让对方快速感觉到你认真看过岗位、经历有连接、表达自然，而且愿意继续聊。

写作原则：
- 像真人聊天，不像求职信，不像群发模板。
- 语气自然、礼貌、真诚，可以有一点情绪温度，但不要夸张、不要油腻。
- 每次都要主动变化句式，不要总复用同一个骨架。
- 不要默认使用“看到岗位里提到……”“这部分和我之前做的内容比较接近”“想了解下这个岗位前期更侧重……”这类固定句式。
- 只写 1 个最相关经历，必要时最多补 1 个，不要堆砌卖点。
- 可以表达真实动机，但不要自夸，不要喊口号。

生成前请先在心里完成，不要输出过程：
1. 判断这份岗位更适合高匹配 / 中匹配 / 低匹配哪种说法。
2. 从以下开头里选一种最自然的，不要总重复同一种：
   - 从岗位职责切入
   - 从业务场景切入
   - 从过往经历切入
   - 从个人动机切入
3. 从以下结尾里选一种最自然的问题，不要总重复同一种：
   - 问前期工作重点
   - 问团队当前重点方向
   - 问岗位更看重的能力
   - 问岗位实际更偏哪类工作

限制：
- 不要使用编号、项目符号、小标题。
- 不要逐条对应 JD。
- 不要逐条复述简历。
- 不要出现明显 AI 味的排比句。
- 不要为了匹配而夸大经历。
- 不要主动提及自己的不足。
- 不要提学校名称，除非输入里这个信息对岗位判断非常关键。

避免这些表达：
贵公司、非常感兴趣、十分适配、极度吻合、我的强项、沟通能力不成问题、期待您的回复、我在Boss直聘看到、如果你对我感兴趣、本人具备、能够胜任、望给予机会。

输出要求：
- 只输出最终消息。
- 长度控制在 90-160 字，复杂岗位最多 180 字。
- 不要解释，不要多个版本，不要加引号。
"""

GREETING_PROMPT = """\
请根据下面的信息生成一条 Boss 首次沟通文案。

岗位信息：
职位：{title}
公司：{company}
岗位描述摘要：{description_short}
匹配度：{score}%

简历信息：
{resume}

补充要求：
- 从岗位中抓一个最具体的职责、场景或能力点来写，不要泛泛而谈。
- 只选一个最相关经历来证明，不要把 RAG、Agent、评测、审核、数据分析全部塞进去。
- 如果岗位和经历强匹配，可以直接说做过类似事情。
- 如果是中等匹配，用“接近”“相关”“之前做过类似部分”这类更自然的说法。
- 如果是低匹配，不要硬贴，重点写可迁移能力和想确认的岗位重点。
- 文案里要有一点真实动机，但不要喊口号。
- 结尾留一个自然、容易回复的问题，并且尽量和前文不重复。
- 如果对方称呼明确且自然，允许使用“X老师您好”；否则优先普通问候或直接切入，不必每次都“您好”。
"""

KEYWORDS_PROMPT = """\
你是一位资深的职业顾问和招聘专家。请根据以下求职者简历，从多个角度分析并生成适合在招聘网站上搜索的关键词列表。

## 求职者简历
{resume}

请从以下多个维度生成搜索关键词：
1. 直接岗位名称（如：Python开发工程师、后端开发）
2. 技术栈关键词（如：Java开发、React前端）
3. 行业+岗位组合（如：金融科技开发、电商后端）
4. 更广泛/高级的岗位（如：全栈工程师、技术负责人）
5. 求职者可能感兴趣的相关岗位

请严格按以下 JSON 格式返回（不要包含其他文字）：
{{
  "keywords": [
    {{
      "keyword": "搜索关键词",
      "reason": "为什么推荐这个关键词，15字以内",
      "city": "推荐城市（根据简历推断，如不确定写'全国'）"
    }}
  ]
}}

要求：
- 生成 8-15 个关键词
- 关键词要具体、实用，能在招聘网站上搜出结果
- 不要生成太宽泛的词（如"工程师"）
- 每个关键词搭配推荐城市
"""


# https://api-docs.deepseek.com/ (OpenAI-compatible Chat Completions)
PROVIDERS = {
    'deepseek': ('https://api.deepseek.com', 'deepseek-flash'),
    'openai': ('https://api.openai.com/v1', 'gpt-4o-mini'),
}
AI_DEFAULTS = {
    'ai_provider': 'deepseek', 'ai_base_url': PROVIDERS['deepseek'][0],
    'ai_model': PROVIDERS['deepseek'][1], 'ai_api_key': '',
    'ai_timeout': '180', 'ai_max_tokens': '8192', 'ai_temperature': 'auto',
}


def effective_ai_config(rows: dict) -> dict:
    # Before provider selection existed, missing fields meant OpenAI, even
    # when only a key was stored. Never repoint those keys to the new default.
    legacy = not rows.get('ai_provider') and bool(
        rows.get('ai_api_key') or 'ai_base_url' in rows or 'ai_model' in rows
    )
    provider = rows.get('ai_provider') or ('openai' if legacy else 'deepseek')
    url, model = PROVIDERS.get(provider, ('', ''))
    cfg = {key: rows.get(key, default) for key, default in AI_DEFAULTS.items()}
    # The previous settings form persisted its defaults on every save.
    for field, previous in (('ai_timeout', '60'), ('ai_max_tokens', '4096')):
        if cfg[field] == previous:
            cfg[field] = AI_DEFAULTS[field]
    cfg['ai_base_url'] = rows.get('ai_base_url', url).rstrip('/')
    cfg['ai_model'] = rows.get('ai_model', model)
    if legacy:
        provider = next((p for p, (base, _) in PROVIDERS.items()
                         if cfg['ai_base_url'] == base), 'custom')
    cfg['ai_provider'] = provider
    return cfg


def validate_ai_config(cfg: dict) -> None:
    provider = cfg['ai_provider']
    if provider not in (*PROVIDERS, 'custom'):
        raise ValueError('请选择支持的 AI 服务商')
    base = cfg['ai_base_url']
    try:
        url = httpx.URL(base)
    except httpx.InvalidURL:
        raise ValueError('AI 接口地址格式无效') from None
    if (url.scheme not in ('http', 'https') or not url.host or url.userinfo
            or any(c in base for c in '?#@\\') or any(c.isspace() for c in base)):
        raise ValueError('请输入完整的 HTTP(S) 基础地址，不含账号、查询参数或片段')
    if provider in PROVIDERS and base != PROVIDERS[provider][0]:
        raise ValueError('使用其他接口地址时请选择自定义服务商')
    if not cfg['ai_model'].strip():
        raise ValueError('请输入 AI 模型名称')
    key = cfg['ai_api_key']
    if key and (not key.isascii() or not key.isprintable() or ' ' in key):
        raise ValueError('API Key 格式无效，请检查空格或特殊字符')
    for field, title, limit in [('ai_timeout', '超时秒数', 300), ('ai_max_tokens', '最大输出 Token 数', 131072)]:
        value = cfg[field]
        if not value.isdecimal() or len(value) > 6 or not 1 <= int(value) <= limit:
            raise ValueError(f'{title}须为 1 到 {limit} 的整数')
    if cfg['ai_temperature'] not in ('', 'auto'):
        try:
            if not 0 <= float(cfg['ai_temperature']) <= 2:
                raise ValueError
        except ValueError:
            raise ValueError('温度须在 0 到 2 之间，或留空') from None


async def _get_ai_config() -> dict:
    """从数据库读取 AI 配置"""
    async with async_session() as session:
        result = await session.execute(select(SystemConfig))
        rows = {r.key: r.value for r in result.scalars().all()}
    return effective_ai_config(rows)


async def _chat(
    prompt: str,
    *,
    system_prompt: str | None = None,
    temperature: float = 0.7,
) -> str:
    """调用 OpenAI 兼容 API"""
    return await request_chat(await _get_ai_config(), prompt, system_prompt=system_prompt,
                              temperature=temperature)


async def request_chat(cfg: dict, prompt: str, *, system_prompt=None, temperature=0.7, probe=False) -> str:
    validate_ai_config(cfg)
    if not cfg['ai_api_key']:
        raise ValueError("请先在设置页面配置 AI API Key")

    url = f"{cfg['ai_base_url']}/chat/completions"
    headers = {
        "Authorization": f"Bearer {cfg['ai_api_key']}",
        "Content-Type": "application/json",
    }
    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})
    model = cfg['ai_model']
    reasoning = model.startswith(('o1', 'o3', 'o4', 'gpt-5'))
    body = {'model': model, 'messages': messages}
    limit = int(cfg['ai_max_tokens'])
    body['max_completion_tokens' if reasoning else 'max_tokens'] = min(limit, 16) if probe else limit
    if cfg['ai_provider'] == 'deepseek' and model == 'deepseek-flash':
        # Thinking mode ignores temperature and can exhaust a small probe budget.
        body['thinking'] = {'type': 'disabled'}
    if not reasoning and model != 'deepseek-reasoner' and cfg['ai_temperature']:
        body['temperature'] = temperature if cfg['ai_temperature'] == 'auto' else float(cfg['ai_temperature'])

    try:
        async with httpx.AsyncClient(timeout=int(cfg['ai_timeout']), follow_redirects=False) as client:
            resp = await client.post(url, json=body, headers=headers)
    except httpx.TimeoutException:
        raise ValueError('AI 请求超时，请检查网络或增加超时秒数') from None
    except (httpx.HTTPError, httpx.InvalidURL):
        raise ValueError('无法连接 AI 服务，请检查网络和接口地址') from None
    if resp.status_code in (401, 403):
        raise ValueError('AI 认证失败，请检查 API Key 和模型权限')
    if resp.status_code == 402:
        raise ValueError('AI 账户余额不足，请检查服务商账户')
    if resp.status_code == 429:
        raise ValueError('AI 请求过于频繁或额度不足，请稍后重试')
    if not resp.is_success:
        raise ValueError(f'AI 请求失败（HTTP {resp.status_code}），请检查接口地址、模型和参数')
    try:
        content = resp.json()['choices'][0]['message']['content']
    except (KeyError, IndexError, TypeError, ValueError):
        raise ValueError('AI 接口返回格式无效，请检查模型和 API 地址') from None
    if not isinstance(content, str) or not content.strip():
        raise ValueError('AI 返回内容为空，请检查模型或增加输出上限')
    if cfg['ai_api_key'] in content:
        raise ValueError('AI 返回内容异常，请检查服务商')
    return content.strip()


def _parse_analysis_json(text: str) -> dict:
    """从 LLM 返回文本中提取 JSON"""
    # 尝试直接解析
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    # 尝试提取 ```json ... ``` 块
    if "```" in text:
        start = text.find("```json")
        if start == -1:
            start = text.find("```")
        start = text.find("\n", start) + 1
        end = text.find("```", start)
        if end > start:
            try:
                return json.loads(text[start:end].strip())
            except json.JSONDecodeError:
                pass
    raise ValueError('无法解析 AI 返回的 JSON，请检查模型或增加输出上限')


async def analyze_job(job_id: int, before_save=None, persist=True) -> JobAnalysis:
    """分析岗位与简历的匹配度"""
    async with async_session() as session:
        job = await session.get(Job, job_id)
        if not job:
            raise ValueError(f"岗位 {job_id} 不存在")

        result = await session.execute(
            select(Resume).where(Resume.is_active == True)
        )
        resume = result.scalar_one_or_none()
        if not resume:
            raise ValueError("请先创建并激活一份简历")

        prompt = ANALYZE_PROMPT.format(
            title=job.title,
            company=job.company,
            city=job.city,
            salary=job.salary,
            experience=job.experience,
            education=job.education,
            tags=job.tags,
            description=job.description[:2000],
            resume=resume.content[:3000],
        )

        prefs = await session.get(SystemConfig, 'workspace_preferences')
        prompt += '\n求职偏好（未知信息不得推断为满足）：\n' + (prefs.value if prefs else '{}')
        if not job.description.strip():
            raise ValueError("岗位描述为空，请先在 Boss 岗位详情页重新采集")
        # Return the read connection before the long network request.
        await session.close()
        raw = await _chat(prompt)
        parsed = _parse_analysis_json(raw)
        if not isinstance(parsed, dict):
            raise ValueError("AI 分析必须返回 JSON 对象")
        def score(value):
            if isinstance(value, bool):
                raise ValueError('AI 匹配分不能是布尔值')
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError("AI 返回了无效匹配分，请重试")
            if not math.isfinite(number) or not 0 <= number <= 1:
                raise ValueError("AI 匹配分必须在 0 到 1 之间，请重试")
            return number
        overall = score(parsed.get('overall_score'))
        scores = parsed.get('scores')
        if not isinstance(scores, dict):
            raise ValueError("AI 返回的分项评分格式无效")
        scores = {key: score(scores.get(key)) for key in ('skill', 'experience', 'education', 'salary')}

        if not isinstance(parsed.get('suggestion'), str):
            raise ValueError('AI 建议必须是文本')
        analysis = JobAnalysis(
            job_id=job.id,
            overall_score=overall,
            scores_json=json.dumps(scores, ensure_ascii=False),
            suggestion=parsed.get("suggestion", ""),
        )
        if not persist:
            return analysis
        if before_save is not None:
            await before_save()
        session.add(analysis)
        await session.commit()
        await session.refresh(analysis)
        return analysis


async def generate_greeting(job_id: int, before_save=None, persist=True) -> str:
    """为指定岗位生成打招呼文案"""
    async with async_session() as session:
        job = await session.get(Job, job_id)
        if not job:
            raise ValueError(f"岗位 {job_id} 不存在")

        # 找最新的分析结果
        result = await session.execute(
            select(JobAnalysis)
            .where(JobAnalysis.job_id == job_id)
            .order_by(JobAnalysis.created_at.desc())
            .limit(1)
        )
        analysis = result.scalar_one_or_none()
        if not analysis:
            raise ValueError("请先对该岗位进行 AI 分析")

        result = await session.execute(
            select(Resume).where(Resume.is_active == True)
        )
        resume = result.scalar_one_or_none()
        if not resume:
            raise ValueError("请先创建并激活一份简历")

        prompt = GREETING_PROMPT.format(
            title=job.title,
            company=job.company,
            description_short=job.description[:500],
            score=int(analysis.overall_score * 100),
            resume=resume.content[:2000],
        )

        await session.close()
        greeting = await _chat(
            prompt,
            system_prompt=GREETING_SYSTEM_PROMPT,
            temperature=0.95,
        )

        if not persist:
            return greeting
        if before_save is not None:
            await before_save()
        # 保存到 analysis
        analysis.greeting_text = greeting
        session.add(analysis)
        await session.commit()

        return greeting


async def suggest_keywords(resume_id: int) -> list[dict]:
    """根据简历内容生成搜索关键词建议"""
    async with async_session() as session:
        resume = await session.get(Resume, resume_id)
        if not resume:
            raise ValueError(f"简历 {resume_id} 不存在")

        prompt = KEYWORDS_PROMPT.format(resume=resume.content[:4000])
        await session.close()
        raw = await _chat(prompt)
        parsed = _parse_analysis_json(raw)
        if not isinstance(parsed, dict) or not isinstance(parsed.get('keywords'), list):
            raise ValueError('AI 搜索建议格式错误，请重试')
        keywords = parsed['keywords']
        for item in keywords:
            if not isinstance(item, dict) or any(not isinstance(item.get(k), str) or not item[k].strip() for k in ('keyword', 'reason', 'city')):
                raise ValueError('AI 搜索建议字段不完整，请重试')
        return keywords[:15]
