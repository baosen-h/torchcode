"""Revise a published classic without rewriting an existing learner exercise."""
from hashlib import sha256
import json

from api.daily import article_problem_key, issue_pack, serialize_articles
from api.daily_classic_topics import validate_classic_coverage
from api.library import imported_plan_id


def article_fingerprint(article):
    return sha256(json.dumps(article, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def revise_classic_article(store, day, source_id, replacement, expected_fingerprint, pack_model):
    with store.connection() as database:
        database.execute('BEGIN IMMEDIATE')
        row = database.execute('SELECT articles_json,pack_json FROM daily_issues WHERE issue_date=?', (day,)).fetchone()
        if row is None:
            raise ValueError('Published edition not found')
        articles = json.loads(row['articles_json'])
        matches = [article for article in articles if article['source_id'] == source_id and article['section'] == 'classic']
        if len(matches) != 1:
            raise ValueError('Expected exactly one classic article')
        previous = matches[0]
        focus = replacement.get('focus_id', '')
        if not focus or focus == 'overview' or not replacement.get('coverage_difference'):
            raise ValueError('Revision needs an explicit distinct focus')
        audit_key = f'daily.revision.{day}.{source_id}.{focus}'
        if database.execute('SELECT 1 FROM metadata WHERE key=?', (audit_key,)).fetchone():
            return False
        if article_fingerprint(previous) != expected_fingerprint:
            raise ValueError('Published article changed since revision was prepared')
        history = [item for edition in database.execute('SELECT articles_json FROM daily_issues WHERE issue_date<?', (day,))
                   for item in json.loads(edition[0])]
        history.extend(article for article in articles if article is not previous)
        revised = {**previous, **replacement, 'source_id': source_id, 'section': 'classic',
                   'exercise_key': f'daily-{day}-classic-{source_id}--{focus}',
                   'previous_task_id': previous['task_id'],
                   'revision_note': '原残差总览与前期重复，本篇已改为投影捷径与形状对齐；旧练习及学习记录保留。',
                   'revision_note_en': 'The repeated residual overview was revised to projection shortcuts and shape alignment. The earlier exercise and learning records are preserved.'}
        validate_classic_coverage(revised, history)
        archive = json.loads(row['pack_json'])
        problems = {problem['key']: problem for problem in archive['problems']}
        combined = [revised if article is previous else {
            **article, 'exercise': problems[article_problem_key(day, article)]} for article in articles]
        pack = pack_model.model_validate(issue_pack(day, combined)).model_dump()
        new_task_id = revised['task_id']
        if new_task_id == previous['task_id'] or database.execute('SELECT 1 FROM custom_tasks WHERE id=?', (new_task_id,)).fetchone():
            raise ValueError('Revision must use a new stable exercise identifier')
        store.import_problems(pack['problems'], True, transaction=database)
        plan_id = imported_plan_id(pack['study_plan']['key'])
        plan = database.execute('SELECT items_json FROM study_plans WHERE id=?', (plan_id,)).fetchone()
        if plan:
            items = json.loads(plan[0])
            for item in items:
                if item['task_id'] == previous['task_id']:
                    item['task_id'] = new_task_id
            database.execute('UPDATE study_plans SET items_json=? WHERE id=?',
                             (json.dumps(items, ensure_ascii=False), plan_id))
        serialized = serialize_articles(combined)
        published = next(article for article in json.loads(serialized) if article['source_id'] == source_id)
        audit = {'before': previous, 'before_exercise': problems[article_problem_key(day, previous)],
                 'before_sha256': expected_fingerprint, 'after_sha256': article_fingerprint(published),
                 'old_task_id': previous['task_id'], 'new_task_id': new_task_id}
        database.execute('UPDATE daily_issues SET articles_json=?,pack_json=? WHERE issue_date=?',
                         (serialized, json.dumps(pack, ensure_ascii=False), day))
        database.execute('INSERT INTO metadata VALUES (?,?)', (audit_key, json.dumps(audit, ensure_ascii=False)))
    return audit
