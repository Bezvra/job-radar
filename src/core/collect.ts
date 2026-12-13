import { withRemote } from './jobPage'
import type { PageJob } from './pageJob'
import type { Job, JobStatus, RawItem, Settings, Source } from './types'
import { parseRss } from './rss'
import { normalize, dedupeKey, type Normalized, postingKey } from './normalize'
import { belowMinSalary, findSalary } from './salary'
import { type ScoreResult, scoreJob, titleInStack } from './scoring'
import { DIRECTION_PATTERNS } from './profile'
import { type Company, COMPANIES_SOURCE_ID, companyJobs, DEV_TITLE } from './companies'
import { joinStages, setStatus } from './stages'

/** How long jobs are kept in storage; also the upper bound for `Settings.maxAgeDays` */
export const MAX_AGE_DAYS = 45

const hostOf = (url: string) => {
    try {
        return new URL(url).hostname
    } catch {
        return ''
    }
}

/** Remember `url` as another site's copy of `job`; a second posting on the same site isn't a copy */
function addAlternate(job: Job, url: string) {
    if (url === job.url || hostOf(url) === hostOf(job.url) || job.alternates?.includes(url)) return
    job.alternates = [...(job.alternates ?? []), url]
}

/** Published (or, without a feed date, first seen) within the last `maxAgeDays` days. */
export function isFresh(job: Job, maxAgeDays: number, now = new Date()): boolean {
    const at = new Date(job.publishedAt ?? job.firstSeen).getTime()
    return now.getTime() - at <= maxAgeDays * 86_400_000
}

/** Not filtered out by age or pay: published recently and not paying less than the user's minimum */
export const isOpenToApply = (job: Job, settings: Settings, now = new Date()) =>
    isFresh(job, settings.maxAgeDays, now) && !belowMinSalary(job.salary, settings.minSalary)

/** Worth applying to: fresh, paying enough (or not saying) and scoring at or above the apply threshold. */
export const isRelevant = (job: Job, settings: Settings, now = new Date()) =>
    job.score >= settings.applyThreshold && isOpenToApply(job, settings, now)

/** Every posting key of a job: its own URL's and its other sites' copies' */
const postingKeys = (job: Job) => [job.url, ...(job.alternates ?? [])].map(postingKey)

/** The stored job for a URL: the same URL, or the same posting under another slug (see postingKey) */
export function findJob(jobs: Record<string, Job>, url: string): Job | undefined {
    const key = postingKey(url)
    return jobs[url] ?? Object.values(jobs).find((j) => postingKeys(j).includes(key))
}

/** The feed item's own title and text, hashed (FNV-1a): whether the site changed the job since it was last seen */
const feedHash = (item: RawItem) => textHash(item.title, item.description)

function textHash(title: string, description: string): string {
    const text = `${title}\n${description}`
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
    return (hash >>> 0).toString(36)
}

const REMOTE_TAIL = withRemote('')

/** The text as the feed gave it: without the «Remote» line a job page added (see withRemote) */
const feedText = (job: Job) =>
    job.description.endsWith(REMOTE_TAIL) ? job.description.slice(0, -REMOTE_TAIL.length) : job.description

/** Shown somewhere but «Сховані»: saved or applied, or open with a score and age that pass (see the report's tabs) */
const shownAsOpen = (job: Job, settings: Settings, now: Date) =>
    job.score >= settings.hideBelow && isOpenToApply(job, settings, now)

/**
 * The site changed a stored job (title or text, under the same posting number): it takes the new version, and keeps
 * the old one as `previous`, marked `changed`. It keeps its status (an update isn't a new job), except that one hidden
 * by hand comes back among the open ones as seen; saved or applied stay where they are.
 * One that would still sit among the hidden is updated quietly: no mark, no history, the same status. True if marked
 */
export function updateJob(job: Job, it: Normalized, hash: string, settings: Settings, now = new Date()): boolean {
    const before = { title: job.title, description: job.description }
    const sameText = it.title === job.title && it.description === feedText(job)
    Object.assign(job, {
        title: it.title,
        url: it.url,
        // The page's remote flag still holds (it isn't fetched again); a company board's comes with its text each time
        description:
            job.pageChecked && job.description.endsWith(REMOTE_TAIL) ? withRemote(it.description) : it.description,
        company: it.company || job.company,
        publishedAt: it.publishedAt ?? job.publishedAt,
        feedHash: hash,
    })
    const { score, reasons, neutral } = scoreJob(job.title, job.description, settings.rules, settings)
    Object.assign(job, { score, reasons, neutral, salary: findSalary(job.title, job.description) })
    const kept = job.status === 'saved' || job.status === 'applied'
    if (sameText || !(kept || shownAsOpen(job, settings, now))) return false
    job.previous = { ...before, changedAt: now.toISOString() }
    job.changed = true
    if (job.status === 'hidden') job.status = 'seen'
    return true
}

/** Pure merge step: feeds' items + existing store → updated store. Testable without chrome APIs. */
export function mergeFeed(
    jobs: Record<string, Job>,
    xml: string,
    sourceId: string,
    settings: Settings,
    now = new Date(),
): Merged {
    return mergeItems(
        jobs,
        parseRss(xml).map((raw) => ({ ...normalize(raw), hash: feedHash(raw) })),
        sourceId,
        settings,
        now,
    )
}

interface Merged {
    added: Job[]
    changed: Job[]
    count: number
}

const DIRECTIONS = Object.values(DIRECTION_PATTERNS)

/**
 * A company's open jobs from its board (see core/companies.ts), merged like a feed's under the companies' source. Its
 * hash is of the job as the board gives it (shaped by companyJobs). Only new jobs that fit are added: a developer's
 * title (DEV_TITLE) naming the user's stack (titleInStack: a tech they want or their direction, as a Djinni feed's
 * category would; a «Senior Backend Engineer» naming TypeScript in its text scored high), and a score and date that
 * keep them out of «Сховані». A board lists every
 * opening (sales, design, finance), some open for months, and those would bury the hidden tab; a longer `maxAgeDays`
 * brings older ones in with the next refresh
 */
export function mergeCompany(
    jobs: Record<string, Job>,
    company: Company,
    data: unknown,
    settings: Settings,
    now = new Date(),
): Merged {
    const items = companyJobs(company, data).map((it) => ({ ...it, hash: textHash(it.title, it.description) }))
    const fresh = (it: Normalized) =>
        !it.publishedAt || now.getTime() - Date.parse(it.publishedAt) <= settings.maxAgeDays * 86_400_000
    const fits = (it: Normalized, r: ScoreResult) =>
        r.score >= settings.hideBelow &&
        fresh(it) &&
        DEV_TITLE.test(it.title) &&
        titleInStack(it.title, settings.rules, DIRECTIONS)
    return mergeItems(jobs, items, COMPANIES_SOURCE_ID, settings, now, fits)
}

/** Feed or board items into the store: dedup by posting, then by title and company; new ones scored and added */
function mergeItems(
    jobs: Record<string, Job>,
    items: (Normalized & { hash: string })[],
    sourceId: string,
    settings: Settings,
    now: Date,
    /** Whether a new item is worth adding (every one by default; existing jobs are always kept up to date) */
    fits: (it: Normalized, scored: ScoreResult) => boolean = () => true,
): Merged {
    const byKey = new Map(Object.values(jobs).map((j) => [dedupeKey(j.title, j.company), j]))
    const byPosting = new Map(Object.values(jobs).flatMap((j) => postingKeys(j).map((k) => [k, j] as const)))
    const added: Job[] = []
    const changed: Job[] = []

    for (const { hash, ...it } of items) {
        const samePosting = jobs[it.id] ?? byPosting.get(postingKey(it.url))
        const existing = samePosting ?? (it.company ? byKey.get(dedupeKey(it.title, it.company)) : undefined)
        if (existing) {
            if (!existing.sourceIds.includes(sourceId)) existing.sourceIds.push(sourceId)
            addAlternate(existing, it.url)
            // Only this site's copy can tell whether this site changed it (not a DOU copy of a Djinni job)
            if (samePosting && postingKey(samePosting.url) === postingKey(it.url)) {
                samePosting.url = it.url // the latest link: one stored before N-iX's got its ?gh_jid= back answered 404
                // A job seen before hashes existed, or saved from the popup: this version is the one to compare with
                if (!samePosting.feedHash) samePosting.feedHash = hash
                else if (samePosting.feedHash !== hash && updateJob(samePosting, it, hash, settings, now))
                    changed.push(samePosting)
            }
            continue
        }
        const scored = scoreJob(it.title, it.description, settings.rules, settings)
        if (!fits(it, scored)) continue
        const { score, reasons, neutral } = scored
        const job: Job = {
            ...it,
            sourceIds: [sourceId],
            firstSeen: now.toISOString(),
            score,
            reasons,
            neutral,
            status: 'new',
            salary: findSalary(it.title, it.description),
            feedHash: hash,
        }
        jobs[job.id] = job
        byKey.set(dedupeKey(job.title, job.company), job)
        byPosting.set(postingKey(job.url), job)
        added.push(job)
    }
    return { added, changed, count: items.length }
}

/** A job from the page open in the user's tab, scored like a feed's; it has no source, so only saved/applied ones stay */
export function pageToJob(page: PageJob, settings: Settings, status: JobStatus, now = new Date()): Job {
    const { guessed, ...job } = page
    const { score, reasons, neutral } = scoreJob(job.title, job.description, settings.rules, settings)
    return {
        ...job,
        sourceIds: [],
        firstSeen: now.toISOString(),
        score,
        reasons,
        neutral,
        status,
        salary: findSalary(job.title, job.description),
    }
}

/** Put a job from the user's tab into the store: a new one as is, a known one (same posting) just takes the status */
export function addPageJob(jobs: Record<string, Job>, job: Job): Job {
    const known = findJob(jobs, job.url)
    if (known) {
        setStatus(known, job.status)
        delete known.changed
    } else {
        jobs[job.id] = job
        // A new job saved as applied from the popup starts its stages like one marked in the report
        if (job.status === 'applied') setStatus(Object.assign(job, { status: 'new' }), 'applied')
    }
    return known ?? job
}

const STATUS_RANK: Record<Job['status'], number> = { new: 0, seen: 1, hidden: 2, saved: 3, applied: 4 }

/**
 * Merge copies of one job: from different sites that only now share a dedupe key (a Djinni job gets its company from
 * its page after the merge, so its DOU copy was stored separately), and one posting stored twice under two slugs
 * (see postingKey; stored before the feed merge knew it). The first seen copy stays and takes the others' sources,
 * URLs and the furthest status (applied over saved over hidden…); of one posting's two versions, it takes the later
 * one's text and keeps the earlier as `previous` (not marked: both were in the report). Returns the ids merged away.
 */
export function mergeDuplicates(jobs: Record<string, Job>): string[] {
    const byKey = new Map<string, Job>()
    const byPosting = new Map<string, Job>()
    const removed: string[] = []
    const oldestFirst = Object.values(jobs).sort((a, b) => a.firstSeen.localeCompare(b.firstSeen))
    for (const job of oldestFirst) {
        const samePosting = postingKeys(job)
            .map((k) => byPosting.get(k))
            .find(Boolean)
        const key = job.company ? dedupeKey(job.title, job.company) : ''
        const sameKey = key ? byKey.get(key) : undefined
        // Two postings on one site with the same title are two jobs
        const otherSite =
            sameKey && ![sameKey.url, ...(sameKey.alternates ?? [])].some((url) => hostOf(url) === hostOf(job.url))
        const kept = samePosting ?? (otherSite ? sameKey : undefined)
        if (!kept) {
            if (key && !sameKey) byKey.set(key, job)
            for (const k of postingKeys(job)) byPosting.set(k, job)
            continue
        }
        for (const id of job.sourceIds) if (!kept.sourceIds.includes(id)) kept.sourceIds.push(id)
        for (const url of [job.url, ...(job.alternates ?? [])]) addAlternate(kept, url)
        for (const k of postingKeys(job)) byPosting.set(k, kept)
        if (samePosting && postingKey(kept.url) === postingKey(job.url)) {
            const at = (j: Job) => j.publishedAt ?? j.firstSeen
            if (at(job) > at(kept)) {
                kept.previous = { title: kept.title, description: kept.description, changedAt: at(job) }
                const { title, url, description, publishedAt, salary, feedHash, score, reasons, neutral } = job
                Object.assign(kept, { title, url, description, publishedAt, salary, feedHash, score, reasons, neutral })
            } else kept.previous ??= { title: job.title, description: job.description, changedAt: at(kept) }
        }
        joinStages(kept, job)
        if (STATUS_RANK[job.status] > STATUS_RANK[kept.status]) kept.status = job.status
        delete jobs[job.id]
        removed.push(job.id)
    }
    return removed
}

/** A fresh job without a company, from a source that allows opening job pages, not checked yet. */
export function needsPageCheck(job: Job, settings: Settings, now = new Date()): boolean {
    const allowed = job.sourceIds.some((id) => settings.sources.find((s) => s.id === id)?.fetchPages)
    return allowed && !job.company && !job.pageChecked && isFresh(job, settings.maxAgeDays, now)
}

/** Re-score everything after rules change (and re-read salaries, for jobs stored before parsing existed); keeps user statuses. */
export function rescoreAll(jobs: Record<string, Job>, settings: Settings): void {
    for (const j of Object.values(jobs)) {
        const { score, reasons, neutral } = scoreJob(j.title, j.description, settings.rules, settings)
        j.score = score
        j.reasons = reasons
        j.neutral = neutral
        j.salary = findSalary(j.title, j.description)
    }
}

/** A fresh start after the wizard: only the jobs the user saved or applied to stay */
export function resetJobs(jobs: Record<string, Job>): void {
    for (const [id, j] of Object.entries(jobs)) if (j.status !== 'saved' && j.status !== 'applied') delete jobs[id]
}

/** Drop old jobs and jobs from removed sources, but never ones the user saved or applied to. */
/**
 * Company jobs whose title no longer names the user's stack (see mergeCompany): added before that check, or before the
 * rules changed. Only jobs from the companies alone, and not saved or applied; a feed's copy keeps a job
 */
export function dropOffStack(jobs: Record<string, Job>, rules: Settings['rules']): void {
    for (const [id, j] of Object.entries(jobs)) {
        if (j.status === 'saved' || j.status === 'applied') continue
        if (j.sourceIds.some((s) => s !== COMPANIES_SOURCE_ID)) continue
        if (!titleInStack(j.title, rules, DIRECTIONS)) delete jobs[id]
    }
}

export function prune(jobs: Record<string, Job>, sources: Source[], now = new Date()): void {
    const cutoff = now.getTime() - MAX_AGE_DAYS * 86_400_000
    // The companies count as a source whether on or off: switching them off is a pause, as with a disabled feed
    const ids = new Set([...sources.map((s) => s.id), COMPANIES_SOURCE_ID])
    for (const [id, j] of Object.entries(jobs)) {
        if (j.status === 'saved' || j.status === 'applied') continue
        if (new Date(j.firstSeen).getTime() < cutoff) delete jobs[id]
        // Every source it came from was removed (another stack in the wizard, a feed deleted in settings); a disabled
        // source still counts, since that's a pause
        else if (!j.sourceIds.some((s) => ids.has(s))) delete jobs[id]
    }
}
