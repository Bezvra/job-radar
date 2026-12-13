import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addPageJob, findJob, mergeDuplicates, mergeFeed } from '../src/core/collect'
import { diffLines } from '../src/core/diff'
import { withRemote } from '../src/core/jobPage'
import { postingKey } from '../src/core/normalize'
import type { Job } from '../src/core/types'
import { NOW, SETTINGS } from './fixtures'

interface Item {
    link: string
    title: string
    text: string
    date?: string
}

const feed = (...items: Item[]) =>
    `<rss><channel>${items
        .map(
            (i) =>
                `<item><title>${i.title}</title><link>${i.link}</link><description>${i.text}</description>` +
                `<pubDate>${i.date ?? 'Mon, 26 Oct 2026 10:00:00 +0000'}</pubDate></item>`,
        )
        .join('')}</channel></rss>`

// The Agroplace job: Djinni renamed it, so its slug changed too, and moved its date
const before: Item = {
    link: 'https://djinni.co/jobs/857600-frontend-engineer-react-next-js/',
    title: 'Senior Frontend Engineer (React / Next.js)',
    text: 'React, TypeScript, Next.js. Remote',
}
const after: Item = {
    link: 'https://djinni.co/jobs/857600-ai-native-frontend-engineer-react-next-js/',
    title: 'Senior AI-Native Frontend Engineer (React / Next.js)',
    text: 'React, TypeScript, Next.js. LLM chat. Remote',
    date: 'Mon, 26 Oct 2026 20:00:00 +0000',
}
const OLD_ID = 'https://djinni.co/jobs/857600-frontend-engineer-react-next-js'

const stored = (status: Job['status'], item = before) => {
    const jobs: Record<string, Job> = {}
    mergeFeed(jobs, feed(item), 'djinni-react', SETTINGS, NOW)
    Object.values(jobs)[0].status = status
    return jobs
}

test('a posting is its number: Djinni slugs and DOU company paths don’t matter', () => {
    assert.equal(postingKey(before.link), postingKey(after.link))
    assert.equal(postingKey('https://djinni.co/jobs/857600-x/'), 'djinni.co#857600')
    assert.equal(postingKey('https://jobs.dou.ua/companies/lis/vacancies/381727/'), 'jobs.dou.ua#381727')
    assert.equal(postingKey('https://www.linkedin.com/jobs/view/1'), 'https://www.linkedin.com/jobs/view/1')
    const jobs = stored('saved')
    assert.equal(findJob(jobs, after.link.replace(/\/$/, ''))?.id, OLD_ID)
    // The popup on the renamed page finds the stored job instead of adding a second one
    addPageJob(jobs, { ...jobs[OLD_ID], id: 'x', url: after.link, status: 'applied' })
    assert.deepEqual(Object.keys(jobs), [OLD_ID])
    assert.equal(jobs[OLD_ID].status, 'applied')
})

test('a renamed job takes the new version, keeps the old one and is marked changed', () => {
    const jobs = stored('seen')
    const { added, changed } = mergeFeed(jobs, feed(after), 'djinni-react', SETTINGS, NOW)
    assert.deepEqual(added, [])
    const job = jobs[OLD_ID]
    assert.deepEqual(changed, [job])
    assert.equal(Object.keys(jobs).length, 1, 'still one job, under its first id')
    assert.equal(job.title, after.title)
    assert.equal(job.url, after.link.replace(/\/$/, ''))
    assert.match(job.description, /LLM chat/)
    assert.equal(job.publishedAt, '2026-10-26T20:00:00.000Z', 'the new date: an old job edited again is fresh')
    assert.deepEqual(job.previous, { title: before.title, description: before.text, changedAt: NOW.toISOString() })
    assert.equal(job.changed, true)
    assert.equal(job.status, 'seen', 'updated, not new: it keeps its status')
    // The same version again: nothing to tell
    assert.deepEqual(mergeFeed(jobs, feed(after), 'djinni-dev', SETTINGS, NOW).changed, [])
})

test('a change keeps saved and applied jobs where they are; one still hidden is updated quietly', () => {
    for (const status of ['new', 'saved', 'applied'] as const) {
        const jobs = stored(status)
        mergeFeed(jobs, feed(after), 'djinni-react', SETTINGS, NOW)
        assert.equal(jobs[OLD_ID].status, status)
        assert.equal(jobs[OLD_ID].changed, true)
    }
    // Hidden by hand and still passing the thresholds: back among the open ones
    const unhidden = stored('hidden')
    mergeFeed(unhidden, feed(after), 'djinni-react', SETTINGS, NOW)
    assert.equal(unhidden[OLD_ID].status, 'seen')
    assert.equal(unhidden[OLD_ID].changed, true)

    // Low-scoring before and after: it would sit among the hidden anyway
    const junior: Item = {
        link: 'https://djinni.co/jobs/812346-junior-angular/',
        title: 'Junior Angular Developer',
        text: 'Angular, office only',
    }
    const jobs = stored('hidden', junior)
    const { changed } = mergeFeed(
        jobs,
        feed({
            ...junior,
            link: 'https://djinni.co/jobs/812346-junior-angular-dev/',
            text: 'Angular, Kyiv office only',
        }),
        'djinni-react',
        SETTINGS,
        NOW,
    )
    const job = Object.values(jobs)[0]
    assert.deepEqual(changed, [])
    assert.equal(job.status, 'hidden')
    assert.equal(job.changed, undefined)
    assert.equal(job.previous, undefined, 'no history either')
    assert.match(job.description, /Kyiv/, 'but the text is the new one')
})

test('a change is told only by the feed’s own text: not by jobs stored before hashes, nor by the page’s remote flag', () => {
    const jobs = stored('seen')
    const job = jobs[OLD_ID]
    delete job.feedHash
    assert.deepEqual(mergeFeed(jobs, feed(after), 'djinni-react', SETTINGS, NOW).changed, [], 'compared from now on')
    assert.ok(job.feedHash)

    const checked = stored('seen')
    checked[OLD_ID].description = withRemote(checked[OLD_ID].description)
    checked[OLD_ID].company = 'Agroplace'
    checked[OLD_ID].pageChecked = true // as checkJobPages leaves it
    assert.deepEqual(mergeFeed(checked, feed(before), 'djinni-react', SETTINGS, NOW).changed, [])
    mergeFeed(checked, feed(after), 'djinni-react', SETTINGS, NOW)
    assert.ok(checked[OLD_ID].description.endsWith(withRemote('')), 'the page’s remote flag still holds')
    assert.equal(checked[OLD_ID].company, 'Agroplace', 'Djinni’s feed has no company')
})

test('one posting stored twice under two slugs becomes one job with the later text', () => {
    const jobs: Record<string, Job> = {}
    mergeFeed(jobs, feed(before), 'djinni-react', SETTINGS, new Date('2026-10-26T12:00:00Z'))
    // As stored before slugs were matched: a separate job
    const second: Record<string, Job> = {}
    mergeFeed(second, feed(after), 'djinni-js', SETTINGS, NOW)
    Object.assign(jobs, second)
    jobs[OLD_ID].status = 'applied'

    assert.deepEqual(mergeDuplicates(jobs), [after.link.replace(/\/$/, '')])
    const job = jobs[OLD_ID]
    assert.equal(job.title, after.title)
    assert.equal(job.previous?.title, before.title)
    assert.equal(job.status, 'applied')
    assert.deepEqual(job.sourceIds, ['djinni-react', 'djinni-js'])
    assert.equal(job.changed, undefined, 'both were in the report already')
})

test('diff: removed lines before the added ones, unchanged lines between', () => {
    assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc\nd'), [
        { type: 'same', text: 'a' },
        { type: 'removed', text: 'b' },
        { type: 'added', text: 'B' },
        { type: 'same', text: 'c' },
        { type: 'added', text: 'd' },
    ])
    assert.ok(
        diffLines('a\n\n  b  c', 'a\nb c\n').every((l) => l.type === 'same'),
        'blank lines and spacing aren’t changes',
    )
})
