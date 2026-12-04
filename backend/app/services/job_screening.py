"""Conservative, deterministic extraction. Unknown facts never become violations."""
import json
import re
from app.models import SystemConfig


def terms(value):
    return [s.strip() for s in re.split(r'[,，;；\n]+', value or '') if s.strip()]


async def preferences(session):
    row = await session.get(SystemConfig, 'workspace_preferences')
    return json.loads(row.value) if row else {}


def enrich(job, prefs):
    raw = job.salary.strip()
    # Only explicit monthly K/万 ranges; never infer annual or daily pay.
    match = re.fullmatch(r'(\d+(?:\.\d+)?)\s*([kK万]?)\s*[-~至–]\s*(\d+(?:\.\d+)?)\s*([kK万])(?:\s*[/／]月)?(?:\s*[·•*xX]\s*(\d+)薪)?', raw)
    low = high = months = None
    if match and ('万' not in raw or re.search(r'[/／]月', raw)):
        a, u, b, v, m = match.groups()
        low = float(a) * (10000 if (u or v) == '万' else 1000)
        high = float(b) * (10000 if v == '万' else 1000)
        months = int(m) if m else None
        if low > high: low = high = None
    structured = dict(salary_min=low, salary_max=high, months=months, city=job.city or None,
                      experience=job.experience or None, education=job.education or None,
                      tags=terms(job.tags), source_url=job.url or None)
    structured['missing_fields'] = [k for k, v in structured.items() if v is None or v == []]
    reasons, unknowns = [], ([] if job.city else ['城市未知'])
    city = prefs.get('city', '').strip()
    if city and city != '全国':
        if job.city and not (job.city.startswith(city) or city.startswith(job.city)): reasons.append('城市不符合偏好: ' + job.city)
    minimum = prefs.get('salary_min', 0)
    if minimum:
        if high is None: unknowns.append('月薪范围未知')
        elif high < minimum: reasons.append('月薪上限低于最低期望')
        elif low < minimum: unknowns.append('月薪范围跨越最低期望')
    text = ' '.join([job.title, job.company, job.description, job.tags]).lower()
    for term in terms(prefs.get('exclude_keywords', '')):
        if term.lower() in text: reasons.append('包含排除关键词: ' + term)
    if prefs.get('remote_only'):
        negative = re.search(r'不支持远程(?:办公|工作)|不允许远程(?:办公|工作)|(?<!非)(?<!不)必须到岗|仅限现场办公|on[- ]site only|no remote work', text)
        positive = re.search(r'(?<!不)支持远程(?:办公|工作)|可远程(?:办公|工作)|非必须到岗', text)
        if negative and not positive: reasons.append('明确不支持远程')
    if not job.description.strip(): unknowns.append('岗位详情不完整')
    return {'structured': structured, 'screening': {'status': 'excluded' if reasons else ('review' if unknowns else 'eligible'), 'reasons': reasons, 'unknowns': unknowns}}
