import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropOffStack, mergeCompany, mergeFeed, prune } from '../src/core/collect'
import {
    COMPANIES,
    COMPANIES_SOURCE_ID,
    companyApiUrl,
    companyFromUrl,
    companyJobs,
    companyKey,
    followedCompanies,
    openToUkraine,
    readBody,
} from '../src/core/companies'
import { withRemote } from '../src/core/jobPage'
import { postingKey } from '../src/core/normalize'
import type { Company, Job } from '../src/core/types'
import { DIRECTION_PATTERNS } from '../src/core/profile'
import { titleInStack } from '../src/core/scoring'
import { NOW, RULES, SETTINGS } from './fixtures'

// What the three boards answer, cut to the fields read (shapes checked against the live APIs in December 2026)
const LEVER = [
    {
        text: 'Senior Frontend Developer (React)',
        hostedUrl: 'https://jobs.lever.co/kyivstar/720e532c-94d4-4fad-9fca-d93a6dc6b177',
        categories: { location: 'Kyiv', allLocations: ['Kyiv', 'Lviv'] },
        workplaceType: 'remote',
        createdAt: Date.parse('2026-10-26T10:00:00Z'),
        descriptionPlain: 'We build a super app.',
        lists: [{ text: 'Requirements', content: '<li>React, TypeScript</li><li>5+ years</li>' }],
        additionalPlain: 'Diia.City',
    },
    {
        text: 'Accountant',
        hostedUrl: 'https://jobs.lever.co/kyivstar/1',
        categories: { location: 'Hanoi', allLocations: ['Hanoi'] },
        workplaceType: 'onsite',
        createdAt: Date.parse('2026-10-26T10:00:00Z'),
        descriptionPlain: 'Ledgers',
    },
]
const GREENHOUSE = {
    jobs: [
        {
            title: 'Senior React Engineer',
            absolute_url: 'https://careers.n-ix.com/jobs/4989904101?gh_jid=4989904101',
            location: { name: 'Europe; Ukraine' },
            first_published: '2026-10-25T11:09:50-04:00',
            content: '&lt;p&gt;React &amp;amp; TypeScript, &lt;strong&gt;Next.js&lt;/strong&gt;&lt;/p&gt;',
        },
        {
            title: 'Senior React Engineer (US)',
            absolute_url: 'https://careers.n-ix.com/jobs/2',
            location: { name: 'Remote - United States' },
            content: 'React',
        },
    ],
}
const ASHBY = {
    jobs: [
        {
            title: 'Senior Frontend Engineer',
            jobUrl: 'https://jobs.ashbyhq.com/preply/c6510778',
            location: 'Barcelona',
            secondaryLocations: [{ location: 'Kyiv, Ukraine' }],
            isRemote: false,
            workplaceType: 'Hybrid',
            publishedAt: '2026-10-26T16:24:00.618+00:00',
            descriptionPlain: 'React and TypeScript',
            isListed: true,
            compensation: { scrapeableCompensationSalarySummary: '$5,000 – $7,000 per month' },
        },
        { title: 'Unlisted', jobUrl: 'https://jobs.ashbyhq.com/preply/x', location: 'Kyiv', isListed: false },
    ],
}

const company = (ats: Company['ats'], slug: string, name: string): Company => ({ ats, slug, name })

test('companies: each board becomes feed-like jobs, only those open to Ukraine', () => {
    const [lever] = companyJobs(company('lever', 'kyivstar', 'Kyivstar.Tech'), LEVER)
    assert.equal(companyJobs(company('lever', 'kyivstar', 'Kyivstar.Tech'), LEVER).length, 1, 'not Hanoi')
    assert.equal(lever.title, 'Senior Frontend Developer (React)')
    assert.equal(lever.company, 'Kyivstar.Tech', 'the list’s name, as DOU writes it')
    assert.equal(lever.publishedAt, '2026-10-26T10:00:00.000Z')
    assert.match(lever.description, /^Location: Kyiv; Lviv\n/)
    assert.match(lever.description, /Requirements\nReact, TypeScript\n5\+ years/)
    assert.ok(lever.description.endsWith(withRemote('')), 'the board’s remote flag, as the page check gives it')

    const gh = companyJobs(company('greenhouse', 'nix', 'N-iX'), GREENHOUSE)
    assert.deepEqual(
        gh.map((j) => [j.id, j.url]),
        [['https://careers.n-ix.com/jobs/4989904101', 'https://careers.n-ix.com/jobs/4989904101?gh_jid=4989904101']],
        'the id without the query, the link with it (N-iX answers 404 without); the US-only job is left out',
    )
    assert.match(gh[0].description, /React & TypeScript, Next\.js/, 'Greenhouse escapes its HTML once more')

    const [ashby, ...rest] = companyJobs(company('ashby', 'preply', 'Preply'), ASHBY)
    assert.equal(rest.length, 0, 'an unlisted job stays out')
    assert.match(ashby.description, /^\$5,000 – \$7,000 per month\nLocation: Barcelona; Kyiv, Ukraine · Hybrid\n/)
    assert.equal(
        companyJobs(company('ashby', 'x', 'X'), { nope: 1 }).length,
        0,
        'an odd answer is no jobs, not a crash',
    )
})

test('companies: open to Ukraine means a Ukrainian place or a remote area that takes it', () => {
    for (const ok of ['Kyiv', 'Lviv, Ukraine', 'Remote - Ukraine', 'Europe', 'Home based - EMEA', 'Anywhere'])
        assert.ok(openToUkraine(ok), ok)
    for (const no of ['Remote', 'Remote - United States', 'San Francisco, CA', 'Warsaw, Poland', 'Odense'])
        assert.equal(openToUkraine(no), false, no)
})

test('companies: a link to a job names its board; the list and the switches decide which are asked', () => {
    assert.deepEqual(companyFromUrl('https://jobs.lever.co/kyivstar/720e532c?lever-source=x'), {
        ats: 'lever',
        slug: 'kyivstar',
        name: 'Kyivstar',
    })
    assert.equal(companyFromUrl('https://job-boards.greenhouse.io/justanswer/jobs/7945365002')?.slug, 'justanswer')
    assert.equal(
        companyFromUrl('https://boards.greenhouse.io/embed/job_app?for=altamiratechnologies&token=1')?.slug,
        'altamiratechnologies',
    )
    assert.equal(companyFromUrl('https://jobs.ashbyhq.com/ruby-labs/abc')?.name, 'Ruby Labs')
    assert.equal(companyFromUrl('https://job-boards.eu.greenhouse.io/delasport/jobs/1'), null, 'another API host')
    assert.equal(companyFromUrl('https://djinni.co/jobs/1-x/'), null)
    assert.equal(companyApiUrl(COMPANIES[0]), 'https://api.lever.co/v0/postings/kyivstar?mode=json')

    const added = company('ashby', 'acme', 'Acme')
    const companies = { enabled: true, off: [companyKey(COMPANIES[0])], added: [added] }
    const followed = followedCompanies({ companies })
    assert.equal(followed.length, COMPANIES.length)
    assert.ok(!followed.includes(COMPANIES[0]) && followed.includes(added))
    assert.deepEqual(followedCompanies({ companies: { ...companies, enabled: false } }), [])
    assert.equal(new Set(COMPANIES.map(companyKey)).size, COMPANIES.length, 'no company listed twice')
})

test('companies: a job stored with a link the site no longer opens takes the board’s link, and stays the same job', () => {
    const nix = company('greenhouse', 'nix', 'N-iX')
    const jobs: Record<string, Job> = {}
    const [job] = mergeCompany(jobs, nix, GREENHOUSE, SETTINGS, NOW).added
    // As an earlier version stored it: the query cut, so careers.n-ix.com answered 404
    job.url = job.id
    job.status = 'saved'
    const { added, changed } = mergeCompany(jobs, nix, GREENHOUSE, SETTINGS, NOW)
    assert.deepEqual([added, changed], [[], []], 'not a new job, nor a changed one')
    assert.equal(jobs[job.id].url, 'https://careers.n-ix.com/jobs/4989904101?gh_jid=4989904101')
    assert.equal(jobs[job.id].status, 'saved')
    assert.equal(jobs[job.id].alternates, undefined)

    // The popup's canonical URL (no query) still finds it
    assert.equal(postingKey('https://careers.n-ix.com/jobs/4989904101'), postingKey(jobs[job.id].url))
})

test('companies: an Ashby job is remote by its workplaceType; isRemote, set on hybrid jobs too, only without one', () => {
    const preply = company('ashby', 'preply', 'Preply')
    const job = (more: object) => companyJobs(preply, { jobs: [{ ...ASHBY.jobs[0], ...more }] })[0].description
    const remote = withRemote('')
    assert.ok(!job({ isRemote: true, workplaceType: 'Hybrid' }).endsWith(remote), 'hybrid, as the page says')
    assert.match(job({ isRemote: true, workplaceType: 'Hybrid' }), /· Hybrid\n/)
    assert.ok(job({ isRemote: false, workplaceType: 'Remote' }).endsWith(remote))
    assert.ok(job({ isRemote: true, workplaceType: undefined }).endsWith(remote))
    assert.ok(!job({ isRemote: false, workplaceType: undefined }).endsWith(remote))

    // Stored as remote by an earlier version: the next refresh makes it hybrid, quietly (the posting didn't change)
    const jobs: Record<string, Job> = {}
    const hybrid = { jobs: [{ ...ASHBY.jobs[0], isRemote: true }] }
    const [stored] = mergeCompany(jobs, preply, hybrid, SETTINGS, NOW).added
    stored.description = withRemote(stored.description)
    stored.feedHash = 'old'
    const { changed } = mergeCompany(jobs, preply, hybrid, SETTINGS, NOW)
    assert.deepEqual(changed, [])
    assert.ok(!jobs[stored.id].description.endsWith(remote))
    assert.equal(jobs[stored.id].changed, undefined)
})

test('companies: only developer jobs in the user’s stack that pass the filters are added; a DOU copy joins them', () => {
    const jobs: Record<string, Job> = {}
    const nix = company('greenhouse', 'nix', 'N-iX')
    const board = {
        jobs: [
            GREENHOUSE.jobs[0],
            {
                ...GREENHOUSE.jobs[0],
                title: 'Accountant',
                absolute_url: 'https://careers.n-ix.com/jobs/3',
                content: '',
            },
            // A fit, but posted five months ago: as stale as a feed's job would be
            {
                ...GREENHOUSE.jobs[0],
                absolute_url: 'https://careers.n-ix.com/jobs/5',
                first_published: '2026-05-27T10:00:00Z',
            },
            // Remote, senior, TypeScript in its text: scored high, but the title names another stack
            {
                ...GREENHOUSE.jobs[0],
                title: 'Senior Backend Engineer',
                absolute_url: 'https://careers.n-ix.com/jobs/6',
                content: 'Node.js and TypeScript services, remote from Europe',
            },
            // Senior, remote and naming React: scored well, yet not a developer's job
            {
                ...GREENHOUSE.jobs[0],
                title: 'Senior Product Designer (Remote)',
                absolute_url: 'https://careers.n-ix.com/jobs/4',
                content: 'You will work with our React and TypeScript developers',
            },
        ],
    }
    const { added, count } = mergeCompany(jobs, nix, board, SETTINGS, NOW)
    assert.equal(count, 5)
    assert.deepEqual(
        added.map((j) => j.title),
        ['Senior React Engineer'],
        'an accountant’s, a designer’s, a backend or a stale job would only fill «Сховані»',
    )
    assert.deepEqual(added[0].sourceIds, [COMPANIES_SOURCE_ID])

    // The same job on DOU («Role в Company, place»): one job with both links
    const dou =
        '<rss><channel><item><title>Senior React Engineer в N-iX, віддалено</title>' +
        '<link>https://jobs.dou.ua/companies/n-ix/vacancies/1/</link><description>React</description></item></channel></rss>'
    assert.deepEqual(mergeFeed(jobs, dou, 'dou-react', SETTINGS, NOW).added, [])
    assert.deepEqual(added[0].sourceIds, [COMPANIES_SOURCE_ID, 'dou-react'])
    assert.deepEqual(added[0].alternates, ['https://jobs.dou.ua/companies/n-ix/vacancies/1'])

    // A company job added before the title check, off the stack: dropped, unless the user kept it
    const backend = {
        ...added[0],
        id: 'b',
        url: 'b',
        title: 'Senior Backend Engineer',
        sourceIds: [COMPANIES_SOURCE_ID],
    }
    const kept = { ...backend, id: 'k', url: 'k', status: 'saved' as const }
    const both = { ...backend, id: 'd', url: 'd', sourceIds: [COMPANIES_SOURCE_ID, 'dou-react'] }
    Object.assign(jobs, { b: backend, k: kept, d: both })
    dropOffStack(jobs, SETTINGS.rules)
    assert.deepEqual(Object.keys(jobs).sort(), [added[0].id, 'd', 'k'].sort())
    for (const id of ['k', 'd']) delete jobs[id]

    // The companies count as a source even when switched off: a pause, like a disabled feed
    prune(jobs, [], NOW)
    assert.equal(Object.keys(jobs).length, 1)
})

test('companies: a title names the user’s stack by a tech they want or their direction', () => {
    const rules = [...RULES, { pattern: DIRECTION_PATTERNS.frontend, weight: 10, label: 'Frontend', titleOnly: true }]
    for (const title of ['Senior Frontend Engineer', 'React Developer', 'Senior Full Stack Engineer (React / Python)'])
        assert.ok(titleInStack(title, rules, Object.values(DIRECTION_PATTERNS)), title)
    for (const title of [
        'Senior Backend Engineer',
        'Senior .Net Engineer',
        'Software Engineer - AI Tooling',
        // A tester's job naming the user's stack
        'Senior Automation QA Engineer (Playwright, TypeScript, AI)',
        'Automation QC (Senior), TypeScript',
        'SDET (React)',
    ])
        assert.ok(!titleInStack(title, rules, Object.values(DIRECTION_PATTERNS)), title)
    // A frontend developer whose CV lists Jest and Playwright (QA techs) still isn't a tester
    const qa = [...rules, { pattern: '\\bplaywright\\b', weight: 10, label: 'Playwright' }]
    assert.ok(
        !titleInStack('Senior Automation QA Engineer (Playwright, TypeScript)', qa, Object.values(DIRECTION_PATTERNS)),
    )
    // Without a direction, Jest alone (a developer's unit tests) doesn't make a tester either
    const jest = [{ pattern: '\\bjest\\b|\\bvitest\\b', weight: 5, label: 'Jest/Vitest' }]
    assert.ok(!titleInStack('Senior QA Engineer (Jest, TypeScript)', jest, Object.values(DIRECTION_PATTERNS)))
    // A tester's own rules: a tester's tool and no developer's direction
    assert.ok(
        titleInStack(
            'Senior Automation QA Engineer (Playwright, TypeScript)',
            qa.slice(-1),
            Object.values(DIRECTION_PATTERNS),
        ),
    )
    assert.ok(!titleInStack('Senior Frontend Engineer', RULES), 'no direction rule, no tech in the title')
})

const WORKABLE = {
    name: 'Globaldev Group',
    jobs: [
        {
            title: 'Senior Frontend Developer',
            url: 'https://apply.workable.com/j/FED361F63B',
            city: 'Kyiv',
            country: 'Ukraine',
            locations: [{ city: 'Warsaw', country: 'Poland', hidden: false }],
            telecommuting: true,
            published_on: '2026-10-26',
            description: '<p>React &amp; TypeScript</p>',
        },
        { title: 'Algo Developer', url: 'https://apply.workable.com/j/2', city: 'Warsaw', country: 'Poland' },
    ],
}
const TEAMTAILOR = `<?xml version="1.0"?><rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel>
<item><title>Frontend Engineer</title><description>&lt;p&gt;React, TypeScript&lt;/p&gt;</description>
<pubDate>Mon, 26 Oct 2026 15:29:06 +0200</pubDate><link>https://careers.jooble.com/jobs/8788982-frontend-engineer</link>
<remoteStatus>hybrid</remoteStatus><tt:locations><tt:location><tt:name>Kyiv</tt:name><tt:city>Kyiv</tt:city>
<tt:country>Ukraine</tt:country></tt:location></tt:locations></item>
<item><title>Sales Manager</title><description>Deals</description><pubDate>Mon, 26 Oct 2026 15:29:06 +0200</pubDate>
<link>https://careers.jooble.com/jobs/1-sales</link><remoteStatus>none</remoteStatus><tt:locations><tt:location>
<tt:name>Madrid</tt:name><tt:city>Madrid</tt:city><tt:country>Spain</tt:country></tt:location></tt:locations></item>
</channel></rss>`

test('companies: Workable’s JSON and Teamtailor’s RSS become jobs too', () => {
    const [wk, ...wkRest] = companyJobs(company('workable', 'globaldevgroup', 'Globaldev Group'), WORKABLE)
    assert.equal(wkRest.length, 0, 'Warsaw only is out')
    assert.equal(wk.url, 'https://apply.workable.com/j/FED361F63B')
    assert.equal(wk.publishedAt, '2026-10-26T00:00:00.000Z')
    assert.match(wk.description, /^Location: Kyiv, Ukraine; Warsaw, Poland\nReact & TypeScript/)
    assert.ok(wk.description.endsWith(withRemote('')))

    const tt = companyJobs(company('teamtailor', 'jooble', 'Jooble'), readBody('teamtailor', TEAMTAILOR))
    assert.deepEqual(
        tt.map((j) => j.title),
        ['Frontend Engineer'],
    )
    assert.equal(tt[0].url, 'https://careers.jooble.com/jobs/8788982-frontend-engineer')
    assert.match(tt[0].description, /^Location: Kyiv, Kyiv, Ukraine · Hybrid\nReact, TypeScript$/)
    assert.equal(tt[0].publishedAt, '2026-10-26T13:29:06.000Z')

    assert.equal(companyFromUrl('https://apply.workable.com/devpro/j/DB94505679/')?.slug, 'devpro')
    assert.equal(companyFromUrl('https://apply.workable.com/j/DB94505679'), null, 'a short link names no company')
    assert.equal(companyFromUrl('https://jooble.teamtailor.com/jobs/8788982-x')?.slug, 'jooble')
    assert.equal(companyFromUrl('https://aplayers.na.teamtailor.com/jobs')?.slug, 'aplayers.na')
    assert.equal(
        companyApiUrl({ ats: 'teamtailor', slug: 'aplayers.na', name: 'A' }),
        'https://aplayers.na.teamtailor.com/jobs.rss',
    )
})
