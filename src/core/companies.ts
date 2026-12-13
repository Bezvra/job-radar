import { MAX_DESCRIPTION } from './defaults'
import { withRemote } from './jobPage'
import type { Normalized } from './normalize'
import { decodeEntities, parseRss, stripHtml } from './rss'
import type { Ats, Company, Settings } from './types'

export type { Ats, Company }

/**
 * Jobs from companies' own career sites, through the public job board APIs of their applicant tracking systems:
 * Lever, Greenhouse and Ashby publish a company's open jobs as JSON for embedding on its site. Each is one request per
 * company, so only companies in a list are asked (never guessed names: boards answer 404 to those, and some ATS
 * throttle a client that asks for many missing ones)
 */

/** The source id company jobs carry in `Job.sourceIds`, as a feed's jobs carry the feed's */
export const COMPANIES_SOURCE_ID = 'companies'

/** What the worker needs to ask the three APIs; optional, asked for when the user turns the companies on */
export const ATS_ORIGINS: Record<Ats, string> = {
    lever: 'https://api.lever.co/*',
    greenhouse: 'https://boards-api.greenhouse.io/*',
    ashby: 'https://api.ashbyhq.com/*',
    workable: 'https://apply.workable.com/*',
    teamtailor: 'https://*.teamtailor.com/*',
}
export const COMPANY_ORIGINS = Object.values(ATS_ORIGINS)

export const ATS_LABELS: Record<Ats, string> = {
    lever: 'Lever',
    greenhouse: 'Greenhouse',
    ashby: 'Ashby',
    workable: 'Workable',
    teamtailor: 'Teamtailor',
}

/**
 * Companies that hire in Ukraine or remotely from Europe, checked against their boards in December 2026: Ukrainian
 * ones first, then international companies with remote roles open to Ukraine. A company only some users want is
 * switched off on the Sources tab; one missing is added there by a link to any of its jobs
 */
export const COMPANIES: Company[] = [
    { ats: 'lever', slug: 'kyivstar', name: 'Kyivstar.Tech' },
    { ats: 'lever', slug: 'ajax', name: 'Ajax Systems' },
    { ats: 'lever', slug: 'vacancies', name: 'United Tech' },
    { ats: 'lever', slug: 'viseven', name: 'Viseven Group' },
    { ats: 'lever', slug: 'eleks', name: 'ELEKS' },
    { ats: 'lever', slug: 'provectus', name: 'Provectus' },
    { ats: 'lever', slug: 'agiliway', name: 'Agiliway' },
    { ats: 'greenhouse', slug: 'nix', name: 'N-iX' },
    { ats: 'greenhouse', slug: 'boosta', name: 'Boosta' },
    { ats: 'greenhouse', slug: 'justanswer', name: 'Pearl (JustAnswer)' },
    { ats: 'greenhouse', slug: 'pindropsecurity', name: 'Pindrop' },
    { ats: 'greenhouse', slug: 'wargamingen', name: 'Wargaming' },
    { ats: 'greenhouse', slug: 'altamiratechnologies', name: 'Altamira' },
    { ats: 'greenhouse', slug: 'pandadoc', name: 'PandaDoc' },
    { ats: 'ashby', slug: 'skelar', name: 'SKELAR' },
    { ats: 'ashby', slug: 'preply', name: 'Preply' },
    { ats: 'ashby', slug: 'solidgate', name: 'Solidgate' },
    { ats: 'ashby', slug: 'holywater', name: 'HOLYWATER TECH' },
    { ats: 'ashby', slug: 'ruby-labs', name: 'Ruby Labs' },
    { ats: 'ashby', slug: 'pragmatike', name: 'Pragmatike' },
    { ats: 'ashby', slug: 'universe', name: 'Universe' },
    { ats: 'ashby', slug: 'RiseGuide', name: 'RiseGuide' },
    { ats: 'ashby', slug: 'obrio', name: 'OBRIO' },
    { ats: 'workable', slug: 'raiffeisen-ukraine', name: 'Raiffeisen Bank' },
    { ats: 'workable', slug: 'devpro', name: 'Dev.Pro' },
    { ats: 'workable', slug: 'globaldevgroup', name: 'Globaldev Group' },
    { ats: 'workable', slug: 'supportyourapp', name: 'SupportYourApp' },
    { ats: 'workable', slug: 'flosum', name: 'Flosum' },
    { ats: 'workable', slug: 'elvtrcom', name: 'ELVTR' },
    { ats: 'teamtailor', slug: 'jooble', name: 'Jooble' },
    { ats: 'teamtailor', slug: 'headway', name: 'Headway Inc' },
    { ats: 'teamtailor', slug: 'everymatrix', name: 'EveryMatrix LTD' },
    { ats: 'teamtailor', slug: 'avenga', name: 'Avenga' },
    { ats: 'teamtailor', slug: 'gloriumtech', name: 'Glorium Technologies' },
    // International, with remote roles open to Ukraine or Europe
    { ats: 'greenhouse', slug: 'canonical', name: 'Canonical' },
    { ats: 'greenhouse', slug: 'doitintl', name: 'DoiT' },
    { ats: 'ashby', slug: 'elevenlabs', name: 'ElevenLabs' },
    { ats: 'ashby', slug: 'clickup', name: 'ClickUp' },
    { ats: 'ashby', slug: 'linear', name: 'Linear' },
    { ats: 'ashby', slug: 'supabase', name: 'Supabase' },
    { ats: 'ashby', slug: 'railway', name: 'Railway' },
    { ats: 'ashby', slug: 'synthesia', name: 'Synthesia' },
    { ats: 'ashby', slug: 'n8n', name: 'n8n' },
]

export const companyKey = (c: Pick<Company, 'ats' | 'slug'>) => `${c.ats}:${c.slug}`

/** The companies a refresh asks: none while they're off, else the built-in ones not switched off and the added ones */
export const followedCompanies = ({ companies }: Pick<Settings, 'companies'>): Company[] =>
    companies.enabled ? [...COMPANIES.filter((c) => !companies.off.includes(companyKey(c))), ...companies.added] : []

export function companyApiUrl(c: Company): string {
    const slug = encodeURIComponent(c.slug)
    switch (c.ats) {
        case 'lever':
            return `https://api.lever.co/v0/postings/${slug}?mode=json`
        case 'greenhouse':
            return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`
        case 'ashby':
            return `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`
        case 'workable':
            return `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`
        case 'teamtailor':
            // A region's boards live under it: <slug>.na.teamtailor.com, kept in the slug as «slug.na»
            return `https://${c.slug.replace(/[^a-z0-9.-]/gi, '')}.teamtailor.com/jobs.rss`
    }
}

/** A board's answer as companyJobs reads it: Teamtailor's RSS as text, the others' JSON parsed */
export const readBody = (ats: Ats, text: string): unknown => (ats === 'teamtailor' ? text : JSON.parse(text))

/** "ruby-labs" → "Ruby Labs": a name for a company added by a link, until it shows its own */
const nameFromSlug = (slug: string) =>
    decodeURIComponent(slug)
        .split(/[-_\s]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ')

/**
 * The company behind a link to one of its jobs (or its board): jobs.lever.co/<slug>/…, job-boards.greenhouse.io/<slug>,
 * boards.greenhouse.io/<slug> (or …/embed/job_app?for=<slug>), jobs.ashbyhq.com/<slug>. Null for anything else, and for
 * Greenhouse's EU boards (job-boards.eu.greenhouse.io), whose API lives on another host
 */
export function companyFromUrl(link: string): Company | null {
    let u: URL
    try {
        u = new URL(link.trim())
    } catch {
        return null
    }
    const host = u.hostname.replace(/^www\./, '')
    const first = u.pathname.split('/').filter(Boolean)[0]
    const make = (ats: Ats, slug: string | null | undefined) => (slug ? { ats, slug, name: nameFromSlug(slug) } : null)
    if (host === 'jobs.lever.co') return make('lever', first)
    if (host === 'job-boards.greenhouse.io' || host === 'boards.greenhouse.io')
        return make('greenhouse', first === 'embed' ? u.searchParams.get('for') : first)
    if (host === 'jobs.ashbyhq.com') return make('ashby', first)
    // apply.workable.com/<slug>/j/<code>; a bare /j/<code> link doesn't name the company
    if (host === 'apply.workable.com') return first === 'j' || first === 'api' ? null : make('workable', first)
    if (host.endsWith('.teamtailor.com')) return make('teamtailor', host.slice(0, -'.teamtailor.com'.length))
    return null
}

/** A job's place names a Ukrainian city or the country */
const UKRAINE =
    /ukrain|україн|kyiv|kiev|київ|lviv|львів|odes|одес|kharkiv|харків|dnipro|дніпр|zhytomyr|ternopil|ivano|vinn|cherkas|chernih|zaporiz|uzhhorod|lutsk|rivne|poltava/i
/** …or a remote area wide enough to take Ukraine: Europe, EMEA, anywhere. A bare «Remote» is often the US only */
const WIDE_REMOTE = /europe|emea|\beu\b|cet\b|anywhere|worldwide|global/i

/**
 * A developer's role by its title. A board lists every opening, and scoring alone lets a «Senior Legal Counsel
 * (remote)» through: it penalizes another stack, not a job with none
 */
export const DEV_TITLE =
    /engineer|develop|programmer|architect|\bdev\b|full.?stack|front.?end|back.?end|\bsre\b|devops|tech(nical)? lead|cto\b|розробн|програміст|інженер/i

/** Whether someone in Ukraine can take a job in these places */
export const openToUkraine = (places: string) => UKRAINE.test(places) || WIDE_REMOTE.test(places)

const htmlText = (html: string) => stripHtml(decodeEntities(html))

interface CompanyJob {
    title: string
    url: string
    places: string[]
    remote: boolean
    /** «Hybrid», «On-site»…, as the board says it, for the office rules */
    workplace?: string
    publishedAt: string | null
    text: string
    salary?: string
}

const iso = (d: string | number | null | undefined) => {
    if (d == null || d === '') return null
    const date = new Date(d)
    return isNaN(date.getTime()) ? null : date.toISOString()
}

/** The boards' JSON, read defensively: a field missing or renamed leaves a job out, not the run */
function readBoard(ats: Ats, data: any): CompanyJob[] {
    switch (ats) {
        case 'lever':
            return (Array.isArray(data) ? data : []).map((j: any) => ({
                title: String(j.text ?? ''),
                url: String(j.hostedUrl ?? ''),
                places: [j.categories?.location, ...(j.categories?.allLocations ?? [])].filter(Boolean),
                remote: j.workplaceType === 'remote',
                workplace:
                    j.workplaceType === 'hybrid' ? 'Hybrid' : j.workplaceType === 'onsite' ? 'On-site' : undefined,
                publishedAt: iso(j.createdAt),
                text: [
                    j.descriptionPlain,
                    ...(j.lists ?? []).map((l: any) => `${l.text ?? ''}\n${htmlText(l.content ?? '')}`),
                    j.additionalPlain,
                ]
                    .filter(Boolean)
                    .join('\n'),
            }))
        case 'greenhouse':
            return (data?.jobs ?? []).map((j: any) => ({
                title: String(j.title ?? ''),
                url: String(j.absolute_url ?? ''),
                places: [j.location?.name, ...(j.offices ?? []).map((o: any) => o.name)].filter(Boolean),
                remote: /remote|home based/i.test(j.location?.name ?? ''),
                publishedAt: iso(j.first_published ?? j.updated_at),
                text: htmlText(j.content ?? ''),
            }))
        case 'ashby':
            return (data?.jobs ?? [])
                .filter((j: any) => j.isListed !== false)
                .map((j: any) => ({
                    title: String(j.title ?? ''),
                    url: String(j.jobUrl ?? ''),
                    places: [j.location, ...(j.secondaryLocations ?? []).map((l: any) => l.location)].filter(Boolean),
                    // The format is workplaceType; isRemote is set on hybrid jobs too (all 109 of Preply's), so it only
                    // counts when there's none
                    remote: j.workplaceType ? j.workplaceType === 'Remote' : j.isRemote === true,
                    workplace:
                        j.workplaceType === 'Hybrid' ? 'Hybrid' : j.workplaceType === 'OnSite' ? 'On-site' : undefined,
                    publishedAt: iso(j.publishedAt),
                    text: String(j.descriptionPlain ?? ''),
                    salary: j.compensation?.scrapeableCompensationSalarySummary ?? undefined,
                }))
        case 'workable':
            return (data?.jobs ?? []).map((j: any) => ({
                title: String(j.title ?? ''),
                url: String(j.url ?? j.shortlink ?? ''),
                places: [
                    [j.city, j.country].filter(Boolean).join(', '),
                    ...(j.locations ?? [])
                        .filter((l: any) => !l.hidden)
                        .map((l: any) => [l.city, l.country].filter(Boolean).join(', ')),
                ].filter(Boolean),
                remote: j.telecommuting === true,
                publishedAt: iso(j.published_on ?? j.created_at),
                text: htmlText(j.description ?? ''),
            }))
        case 'teamtailor':
            return typeof data === 'string' ? readTeamtailor(data) : []
    }
}

/** Teamtailor's RSS: the usual items, with the places and remote status in its own tags */
function readTeamtailor(xml: string): CompanyJob[] {
    const blocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1])
    return parseRss(xml).map((item, i) => {
        const block = blocks[i] ?? ''
        const status = block.match(/<remoteStatus>([^<]*)<\/remoteStatus>/)?.[1] ?? ''
        const places = [...block.matchAll(/<tt:location>([\s\S]*?)<\/tt:location>/g)].map((m) => {
            const field = (name: string) => m[1].match(new RegExp(`<tt:${name}>([^<]*)</tt:${name}>`))?.[1] ?? ''
            return [field('name'), field('city'), field('country')].filter(Boolean).join(', ')
        })
        return {
            title: item.title,
            url: item.link,
            places,
            remote: status === 'fully',
            workplace: status === 'hybrid' ? 'Hybrid' : undefined,
            publishedAt: iso(item.pubDate),
            text: htmlText(item.description),
        }
    })
}

/**
 * A company's open jobs that someone in Ukraine can take, shaped like a feed's (see normalize): the salary first (where
 * findSalary trusts a bare amount), then a «Location:» line (places and format, for the city and office rules), the
 * text, and the board's remote flag as the usual last «Remote» line. The company is the list's name, not the title's
 * «at …», so its jobs join their DOU copies
 */
export function companyJobs(company: Company, data: unknown): Normalized[] {
    return readBoard(company.ats, data)
        .filter((j) => j.title && j.url && openToUkraine(j.places.join(' | ')))
        .map((j) => {
            const where = [...new Set(j.places)].join('; ')
            const head = [j.salary, `Location: ${[where, j.workplace].filter(Boolean).join(' · ')}`].filter(Boolean)
            const description = [...head, j.text].join('\n')
            return {
                // The id without the query, the link as the board gives it: N-iX's careers site (Greenhouse) answers
                // 404 without its ?gh_jid=
                id: j.url.replace(/[?#].*$/, '').replace(/\/$/, ''),
                title: j.title.trim(),
                company: company.name,
                url: j.url.replace(/#.*$/, ''),
                // Cut before the «Remote» line, so the cut can't take it
                description: j.remote
                    ? withRemote(description.slice(0, MAX_DESCRIPTION - 20))
                    : description.slice(0, MAX_DESCRIPTION),
                publishedAt: j.publishedAt,
            }
        })
}
