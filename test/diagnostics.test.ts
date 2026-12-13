import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diagnostics } from '../src/core/diagnostics'
import { issueUrl } from '../src/core/feedback'
import type { Job } from '../src/core/types'
import { NOW, SETTINGS } from './fixtures'

test('diagnostics: what a bug report needs, and nothing personal', () => {
    const settings = {
        ...SETTINGS,
        telegram: { enabled: true, botToken: '123456:SECRET-token', chatId: '987654321' },
    }
    const job = { id: 'a', title: 'Secret Project Lead', description: 'confidential', status: 'saved' } as Job
    const text = diagnostics({
        version: '0.4.3',
        userAgent: 'Chrome/156',
        browserLanguage: 'uk-UA',
        settings,
        jobs: { a: job, b: { ...job, id: 'b', status: 'new' } },
        lastRun: {
            at: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
            results: [
                { name: 'Djinni · React.js', ok: true, count: 12 },
                { name: 'DOU · Front End', ok: false, count: 0, error: 'HTTP 429' },
            ],
            newRelevant: 2,
        },
        alarm: { scheduledTime: NOW.getTime() + 90 * 60_000, periodInMinutes: 180 },
        now: NOW,
    })
    for (const expected of [
        'IT Job Radar 0.4.3',
        'every 3 h',
        'in 90 min, period 180 min',
        '30 min ago',
        'ERR DOU · Front End: 0 (HTTP 429)',
        `Sources (${SETTINGS.sources.filter((s) => s.enabled).length} enabled`,
        'Jobs: 2 (saved 1, new 1)',
        'token set, chat set',
    ])
        assert.ok(text.includes(expected), expected)
    for (const secret of ['SECRET', '987654321', 'Secret Project', 'confidential', SETTINGS.rules[0].pattern])
        assert.ok(!text.includes(secret), secret)
})

test('diagnostics: an earlier failed run is shown under the last one, unless it is the last one', () => {
    const run = (minutesAgo: number, error?: string) => ({
        at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
        results: [{ name: 'Djinni · React.js', ok: !error, count: error ? 0 : 4, error }],
        newRelevant: 0,
    })
    const base = {
        version: '0.4.14',
        userAgent: 'Chrome/156',
        browserLanguage: 'uk-UA',
        settings: SETTINGS,
        jobs: {},
        alarm: null,
        now: NOW,
    }
    const failed = run(10, 'TimeoutError: signal timed out')
    const text = diagnostics({ ...base, lastRun: run(2), lastFailedRun: failed })
    assert.ok(text.includes('ok  Djinni · React.js: 4'))
    assert.ok(text.includes(`Last failed run: ${failed.at} (10 min ago)`))
    assert.ok(text.includes('ERR Djinni · React.js: 0 (TimeoutError: signal timed out)'))

    const same = diagnostics({ ...base, lastRun: failed, lastFailedRun: failed })
    assert.ok(!same.includes('Last failed run'))
})

test('diagnostics: a run that started after the last saved one is shown as unfinished', () => {
    const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()
    const lastRun = { at: at(250), results: [], newRelevant: 0 }
    const base = {
        version: '0.6.5',
        userAgent: 'Chrome/155',
        browserLanguage: 'en-US',
        settings: SETTINGS,
        jobs: {},
        lastRun,
        alarm: null,
        now: NOW,
    }
    const text = diagnostics({ ...base, runStarted: at(100) })
    assert.ok(text.includes(`Unfinished run: started ${at(100)} (100 min ago), still running or stopped before saving`))
    assert.ok(!diagnostics({ ...base, runStarted: lastRun.at }).includes('Unfinished'), 'it saved')
    assert.ok(!diagnostics(base).includes('Unfinished'), 'from before this was recorded')
})

test('feedback: a bug report opens the issue form with the diagnostics filled in', () => {
    const url = new URL(issueUrl('bug', 'IT Job Radar 0.4.6\nLast run: never'))
    assert.equal(url.origin + url.pathname, 'https://github.com/Bezvra/job-radar/issues/new')
    assert.equal(url.searchParams.get('template'), 'bug.yml')
    assert.equal(url.searchParams.get('diagnostics'), 'IT Job Radar 0.4.6\nLast run: never')
    assert.equal(new URL(issueUrl('bug', 'x'.repeat(10_000))).searchParams.get('diagnostics')!.length, 4000)
    assert.equal(new URL(issueUrl('idea')).searchParams.get('diagnostics'), null)
})
