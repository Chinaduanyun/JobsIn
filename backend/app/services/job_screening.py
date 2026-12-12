"""Conservative, deterministic extraction. Unknown facts never become violations."""
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit
from app.models import SystemConfig


def boss_detail_url(url):
    """Canonical collection link. Never persist navigation tokens or tracking."""
    if not url or '\\' in url or any(c.isspace() for c in url):
        return ''
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ''
    if parsed.scheme and parsed.scheme != 'https':
        return ''
    if parsed.netloc.lower() not in ('www.zhipin.com', 'zhipin.com', 'm.zhipin.com'):
        if not url.startswith('/job_detail/'):
            return ''
    if not re.fullmatch(r'/job_detail/[A-Za-z0-9_~-]+\.html', parsed.path):
        return ''
    ids = [(k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True)
           if k.lower() in ('id', 'jobid', 'job_id', 'encryptjobid', 'positionid', 'position_id')]
    return 'https://www.zhipin.com' + parsed.path + ('?' + urlencode(ids) if ids else '')


def posting_url(url):
    # Unknown sites and routes can carry their entire identity in a query or hash.
    return boss_detail_url(url) or url


def posting_key(job):
    if job.url.strip():
        return ('url', posting_url(job.url))
    # Manual entries have no source ID. Require matching content, not just a role.
    if job.platform == 'manual' and all(s.strip() for s in (job.company, job.title, job.description)):
        return ('manual', *(' '.join(s.split()) for s in (job.company, job.title, job.description,
                                                          job.city, job.salary, job.experience, job.education)))
    return ('row', job.id)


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
    structured = dict(salary_min=low, salary_max=high, months=months, city=job.city.strip() or None,
                      experience=job.experience.strip() or None, education=job.education.strip() or None,
                      tags=terms(job.tags), source_url=job.url.strip() or None)
    missing = [k for k, v in structured.items() if v is None or v == []]
    missing.extend(k for k in ('title', 'company', 'description', 'salary') if not getattr(job, k).strip())
    structured['missing_fields'] = missing
    reasons, unknowns, matches = [], ([] if structured['city'] else ['城市未知']), []
    city = prefs.get('city', '').strip()
    if city and city != '全国':
        location = structured['city']
        if location and not (location.startswith(city) or city.startswith(location)):
            reasons.append('城市不符合偏好: ' + location)
        elif location == city:
            matches.append('工作地点符合目标城市：' + city)
    minimum = prefs.get('salary_min', 0)
    if minimum:
        if high is None: unknowns.append('月薪范围未知')
        elif high < minimum: reasons.append('月薪上限低于最低期望')
        elif low < minimum: unknowns.append('月薪范围跨越最低期望')
        else: matches.append(f'标注的月薪下限达到期望的 {minimum:,} 元')
    text = ' '.join([job.title, job.company, job.description, job.tags]).lower()
    role_text = ' '.join([job.title, job.description, job.tags]).lower()
    hits = [term for term in terms(prefs.get('keywords', '')) if term.lower() in role_text]
    if hits:
        matches.append('岗位信息提到目标关键词：' + '、'.join(hits[:3]))
    for term in terms(prefs.get('exclude_keywords', '')):
        if term.lower() in text: reasons.append('包含排除关键词: ' + term)
    if prefs.get('remote_only'):
        negative = re.search(r'不支持远程(?:办公|工作)|不允许远程(?:办公|工作)|(?<!非)(?<!不)必须到岗|仅限现场办公|on[- ]site only|no remote work', text)
        positive = re.search(r'(?<!不)支持远程(?:办公|工作)|可远程(?:办公|工作)|非必须到岗', text)
        if negative and not positive: reasons.append('明确不支持远程')
    if not job.description.strip(): unknowns.append('岗位详情不完整')
    return {'structured': structured, 'screening': {'status': 'excluded' if reasons else ('review' if unknowns else 'eligible'), 'reasons': reasons, 'unknowns': unknowns, 'matches': matches}}
