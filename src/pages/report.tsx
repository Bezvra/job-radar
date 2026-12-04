import { render } from 'preact'
import { REPO_URL } from '../core/feedback'
import { openIssue } from './feedback'
import { useState } from 'preact/hooks'
import { isOpenToApply } from '../core/collect'
import { COMPANIES_SOURCE_ID } from '../core/companies'
import { STAGES, stageOf } from '../core/stages'
import type { Job, JobStatus, Settings, Stage } from '../core/types'
import { getJobs, getLastRun, getPaused, getSettings } from '../services/storage'
import { JobCard } from './components/JobCard'
import { RunStatus } from './components/RunStatus'
import { useStorage } from './hooks/useStorage'
import { t } from '../i18n'
import { applyLocale, PLATFORMS, type Platform, platformsOf } from './utils'

type Tab = 'apply' | 'maybe' | 'saved' | 'applied' | 'hidden'

const TABS: Tab[] = ['apply', 'maybe', 'saved', 'applied', 'hidden']

// Saved/applied jobs stay in their tabs regardless of score, age or pay; the rest are hidden when low-scoring, stale or underpaid
function inTab(j: Job, t: Tab, settings: Settings): boolean {
    const open = j.status === 'new' || j.status === 'seen'
    const visible = open && j.score >= settings.hideBelow && isOpenToApply(j, settings)
    switch (t) {
        case 'saved':
            return j.status === 'saved'
        case 'applied':
            return j.status === 'applied'
        case 'hidden':
            return j.status === 'hidden' || (open && !visible)
        case 'apply':
            return visible && j.score >= settings.applyThreshold
        case 'maybe':
            return visible && j.score < settings.applyThreshold
    }
}

type Sort = 'newest' | 'score'

// Per-viewer conveniences: storage can be unavailable, and then the switch simply starts at its first option
function remembered<T extends string>(key: string, options: readonly T[]): [() => T, (value: T) => void] {
    const load = () => {
        try {
            const saved = localStorage.getItem(key)
            return options.includes(saved as T) ? (saved as T) : options[0]
        } catch {
            return options[0]
        }
    }
    const save = (value: T) => {
        try {
            localStorage.setItem(key, value)
        } catch {
            // not remembered, still applied
        }
    }
    return [load, save]
}

/** Where a job came from, for the switch: a site, or a company's own career site (core/companies.ts) */
type Site = Platform | 'companies' | 'all'

const fromSite = (j: Job, site: Site, settings: Settings) =>
    site === 'all' ||
    (site === 'companies' ? j.sourceIds.includes(COMPANIES_SOURCE_ID) : platformsOf(j, settings).includes(site))

const [loadPlatform, savePlatform] = remembered<Site>('report.platform', [
    'all',
    ...PLATFORMS.map((p) => p.id),
    'companies',
])
const [loadSort, saveSort] = remembered<Sort>('report.sort', ['newest', 'score'])

const newestFirst = (a: Job, b: Job) => (b.publishedAt ?? b.firstSeen).localeCompare(a.publishedAt ?? a.firstSeen)
// On «Подав»: what's moving first, then what waits, the closed ones last
const STAGE_ORDER: Record<Stage, number> = { offer: 0, process: 1, waiting: 2, rejected: 3 }
const byStage = (a: Job, b: Job) => STAGE_ORDER[stageOf(a)] - STAGE_ORDER[stageOf(b)]

const SORTS: Record<Sort, (a: Job, b: Job) => number> = {
    // Published at the same time: the higher score first
    newest: (a, b) => newestFirst(a, b) || b.score - a.score,
    score: (a, b) => b.score - a.score || newestFirst(a, b),
}

function App() {
    const jobs = useStorage(getJobs)
    const settings = useStorage(getSettings)
    const lastRun = useStorage(getLastRun)
    const paused = useStorage(getPaused)
    const [tab, setTab] = useState<Tab>('apply')
    const [query, setQuery] = useState('')
    const [platform, setPlatform] = useState(loadPlatform)
    const [sort, setSort] = useState(loadSort)
    const [refreshing, setRefreshing] = useState(false)
    const [stage, setStage] = useState<Stage | 'all'>('all')

    if (!jobs || !settings) return null
    applyLocale(settings)

    // The platform narrows everything below, tab counts included
    // «Компанії» only once there's something to show: the company sites are on, or their jobs are still here
    const sites: { id: Site; label: string; title?: string }[] = [
        { id: 'all', label: t.report.all },
        ...PLATFORMS,
        ...(settings.companies.enabled || Object.values(jobs).some((j) => j.sourceIds.includes(COMPANIES_SOURCE_ID))
            ? [{ id: 'companies' as const, label: t.report.companies, title: t.report.companiesTitle }]
            : []),
    ]
    // A remembered «Компанії» with no button left (switched off, their jobs gone) shows everything
    const site = sites.some((s) => s.id === platform) ? platform : 'all'
    const all = Object.values(jobs).filter((j) => fromSite(j, site, settings))
    const choosePlatform = (p: Site) => {
        setPlatform(p)
        savePlatform(p)
    }
    const chooseSort = (s: Sort) => {
        setSort(s)
        saveSort(s)
    }
    const q = query.toLowerCase()
    const inStage = (j: Job, s: Stage | 'all') => tab !== 'applied' || s === 'all' || stageOf(j) === s
    const searched = all
        .filter((j) => inTab(j, tab, settings))
        .filter((j) => !q || `${j.title} ${j.company} ${j.note ?? ''} ${j.description}`.toLowerCase().includes(q))
    const list = searched
        .filter((j) => inStage(j, stage))
        // Changed on the site since the user last acted on it: first, whichever the sort (on «Подав», within its stage)
        .sort(
            (a, b) =>
                (tab === 'applied' ? byStage(a, b) : 0) ||
                Number(!!b.changed) - Number(!!a.changed) ||
                SORTS[sort](a, b),
        )

    // The page re-renders via the storage listener once the write lands
    // The worker writes jobs (so a running refresh can't undo this); the card updates from the storage change
    const setStatus = (ids: string[], status: JobStatus) =>
        chrome.runtime.sendMessage({ type: 'set-status', ids, status })

    // Only what is on screen (current tab and search), so jobs the user hasn't looked at keep their mark. New ones
    // become seen; a changed one keeps its status (saved, applied…), which takes the «changed» mark off (see set-status)
    const unseen = list.filter((j) => j.status === 'new' || j.changed)
    const markAllSeen = () => {
        const byStatus = new Map<JobStatus, string[]>()
        for (const j of unseen) {
            const status = j.status === 'new' ? 'seen' : j.status
            byStatus.set(status, [...(byStatus.get(status) ?? []), j.id])
        }
        for (const [status, ids] of byStatus) void setStatus(ids, status)
    }

    const refresh = async () => {
        setRefreshing(true)
        try {
            await chrome.runtime.sendMessage({ type: 'refresh' })
        } finally {
            setRefreshing(false)
        }
    }

    return (
        <div class="wrap">
            <header>
                <div class="brand">
                    <img src="icon.png" alt="" width={48} height={48} />
                    <div>
                        <h1>IT Job Radar</h1>
                        <RunStatus run={lastRun} />
                        {paused && (
                            <a class="paused-tag" href="options.html#general">
                                ❚❚ {t.report.pausedTag}
                            </a>
                        )}
                    </div>
                </div>
                <div class="actions">
                    <button class="primary" disabled={refreshing} onClick={refresh}>
                        {refreshing ? t.report.refreshing : t.report.refresh}
                    </button>
                    <a class="btn" href="options.html">
                        {t.common.settings}
                    </a>
                </div>
            </header>
            <nav>
                {TABS.map((id) => (
                    <button key={id} aria-pressed={id === tab} onClick={() => setTab(id)}>
                        {t.report.tabs[id]} {all.filter((j) => inTab(j, id, settings)).length}
                    </button>
                ))}
                {unseen.length > 0 && (
                    <button class="mark-seen" onClick={markAllSeen}>
                        {t.report.markSeen(unseen.length)}
                    </button>
                )}
            </nav>
            {paused && (
                <div class="notice">
                    {t.report.paused((s) => (
                        <a href="options.html#general">{s}</a>
                    ))}
                </div>
            )}
            {!settings.sources.some((s) => s.enabled) && !settings.companies.enabled && (
                <div class="notice">
                    {t.report.noSources(
                        (s) => (
                            <a href="onboarding.html">{s}</a>
                        ),
                        (s) => (
                            <a href="options.html#sources">{s}</a>
                        ),
                    )}
                </div>
            )}
            {!settings.rules.length && (
                <div class="notice">
                    {t.report.noRules(
                        (s) => (
                            <a href="onboarding.html">{s}</a>
                        ),
                        (s) => (
                            <a href="options.html#filters">{s}</a>
                        ),
                    )}
                </div>
            )}
            <div class="filters">
                <input
                    class="search"
                    type="search"
                    placeholder={t.report.search}
                    value={query}
                    onInput={(e) => setQuery(e.currentTarget.value)}
                />
                <div class="segmented" role="group" aria-label={t.report.platform}>
                    {sites.map((p) => (
                        <button
                            key={p.id}
                            title={p.title}
                            aria-pressed={p.id === site}
                            onClick={() => choosePlatform(p.id)}
                        >
                            {p.label}
                        </button>
                    ))}
                </div>
                <div class="segmented" role="group" aria-label={t.report.sort}>
                    {(['newest', 'score'] as Sort[]).map((id) => (
                        <button key={id} aria-pressed={id === sort} onClick={() => chooseSort(id)}>
                            {t.report.sorts[id]}
                        </button>
                    ))}
                </div>
            </div>
            {tab === 'applied' && (
                <nav class="stage-filter" aria-label={t.stages.label}>
                    {(['all', ...STAGES] as const).map((s) => (
                        <button key={s} aria-pressed={s === stage} onClick={() => setStage(s)}>
                            {s === 'all' ? t.stages.all : t.stages.names[s]}{' '}
                            {searched.filter((j) => inStage(j, s)).length}
                        </button>
                    ))}
                </nav>
            )}
            <main>
                {list.length ? (
                    list.map((j) => (
                        <JobCard
                            key={j.id}
                            job={j}
                            settings={settings}
                            onStatus={(job, status) => setStatus([job.id], status)}
                        />
                    ))
                ) : (
                    <div class="empty">{all.length ? t.report.empty : t.report.firstRun}</div>
                )}
            </main>
            <footer class="page-foot">
                <button class="link" onClick={() => void openIssue('bug')}>
                    {t.feedback.bug}
                </button>
                <button class="link" onClick={() => void openIssue('idea')}>
                    {t.feedback.idea}
                </button>
                <a href={REPO_URL} target="_blank" rel="noopener">
                    GitHub
                </a>
            </footer>
        </div>
    )
}

render(<App />, document.getElementById('app')!)
