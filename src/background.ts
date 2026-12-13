import {
    getLastRun,
    getPaused,
    getSettings,
    getJobs,
    saveJobs,
    saveLastRun,
    saveRunStarted,
    savePaused,
    saveSettings,
    type RunLog,
} from './services/storage'
import {
    addPageJob,
    isRelevant,
    mergeDuplicates,
    dropOffStack,
    mergeCompany,
    mergeFeed,
    needsPageCheck,
    prune,
    rescoreAll,
    resetJobs,
} from './core/collect'
import { importJobs } from './core/backup'
import {
    ATS_LABELS,
    ATS_ORIGINS,
    COMPANIES_SOURCE_ID,
    companyApiUrl,
    followedCompanies,
    readBody,
} from './core/companies'
import { MAX_SOURCES, MIN_INTERVAL_HOURS } from './core/defaults'
import { parseJobPosting, withRemote } from './core/jobPage'
import { upgradeRules } from './core/profile'
import { resolveLocale, setLocale, t } from './i18n'
import {
    answerCallback,
    getUpdates,
    jobKey,
    parseCallback,
    sendJobs,
    sendTest,
    type TelegramUpdate,
    updateKeyboard,
} from './services/telegram'
import { closeStale, setStage, setStatus } from './core/stages'
import type { Ats, Job, JobStatus, Settings, Stage } from './core/types'

const ALARM = 'job-radar-refresh'
/** Restarts the Telegram button polling if Chrome stopped the worker (see pollTelegram) */
const POLL_ALARM = 'job-radar-telegram'

/** The worker's texts (notifications, Telegram, score reasons, run errors) follow the interface language too */
const applyLocale = (settings: Settings) => setLocale(resolveLocale(settings.locale, navigator.language))

/**
 * Only the worker writes `jobs`, and one write at a time: pages send messages (set-status, add-job, settings-changed)
 * instead of saving the whole map themselves, which used to undo a refresh or be undone by it
 */
let jobsWrite: Promise<unknown> = Promise.resolve()
function writeJobs<T>(fn: () => Promise<T>): Promise<T> {
    const next = jobsWrite.then(fn)
    jobsWrite = next.catch(() => undefined)
    return next
}

/**
 * The user's edit of some jobs (a status, a stage, a note), given the ids a running refresh found changed on the site
 * (none outside a refresh). Returns the jobs it touched
 */
type Edit = (jobs: Record<string, Job>, foundChanged: ReadonlySet<string>) => Job[]

/**
 * A refresh works on its own copy of the jobs for a minute or so. Edits made meanwhile are saved right away and also
 * kept here, so its final write applies them again instead of restoring the old jobs
 */
const editsDuringRefresh: Edit[] = []

/** Saves the user's edit now, and has a running refresh apply it too */
async function editJobs(edit: Edit): Promise<Job[]> {
    if (running) editsDuringRefresh.push(edit)
    return writeJobs(async () => {
        const jobs = await getJobs()
        const touched = edit(jobs, new Set())
        await saveJobs(jobs)
        return touched
    })
}

/**
 * Keeps the alarm if its period is still right (saving the settings used to push the next refresh back by a whole
 * interval). A new one is timed from the last run, so a refresh that's due (or missed while the browser was closed)
 * runs in a minute
 */
async function schedule(): Promise<void> {
    const [{ intervalHours }, lastRun, alarm] = await Promise.all([
        getSettings(),
        getLastRun(),
        chrome.alarms.get(ALARM),
    ])
    await schedulePolling()
    // Paused: no scheduled refresh; resuming times the next one from the last run, so an overdue one comes in a minute
    if (await getPaused()) return void (await chrome.alarms.clear(ALARM))
    const period = Math.max(MIN_INTERVAL_HOURS, intervalHours) * 60
    if (alarm?.periodInMinutes === period) return
    const sinceLast = lastRun ? (Date.now() - Date.parse(lastRun.at)) / 60_000 : Infinity
    await chrome.alarms.clear(ALARM)
    await chrome.alarms.create(ALARM, { delayInMinutes: Math.max(1, period - sinceLast), periodInMinutes: period })
}

/**
 * Chrome stops an idle service worker after 30 seconds, and fetches and timers don't count as activity, only
 * extension API calls do. A refresh with page checks takes longer than that and used to be cut off before saving
 * anything (the run's jobs, its log), so the next alarm checked the same pages again
 */
function keepAlive(): () => void {
    const timer = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000)
    return () => clearInterval(timer)
}

const telegramReady = ({ telegram: tg }: Settings) => tg.enabled && !!tg.botToken && !!tg.chatId

/** The watchdog alarm runs while Telegram is set up, and starts the polling now */
async function schedulePolling(): Promise<void> {
    if (!telegramReady(await getSettings())) return void (await chrome.alarms.clear(POLL_ALARM))
    if (!(await chrome.alarms.get(POLL_ALARM))) await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 })
    void pollTelegram()
}

/** Statuses set from the report or Telegram: saved now, and kept by a running refresh. Returns the jobs found */
async function setStatuses(ids: string[], status: JobStatus): Promise<Job[]> {
    const now = new Date() // the same applied date when a running refresh applies it again
    const found = await editJobs((jobs, foundChanged) =>
        ids
            .filter((id) => jobs[id])
            .map((id) => {
                setStatus(jobs[id], status, now)
                // Any status, the same one too, means the user has seen the change, unless this refresh just found it
                if (!foundChanged.has(id)) delete jobs[id].changed
                return jobs[id]
            }),
    )
    await updateBadge()
    return found
}

/** The bot's offset (the next update to read) is kept per bot, so a new token doesn't skip the new bot's updates */
async function telegramOffset(bot: string): Promise<number> {
    const { tgOffset } = await chrome.storage.local.get('tgOffset')
    const saved = tgOffset as { bot: string; offset: number } | undefined
    return saved?.bot === bot ? saved.offset : 0
}

/** A press of a job's button in Telegram: set the status, say so, and redraw the buttons */
async function handleUpdate(update: TelegramUpdate, settings: Settings): Promise<void> {
    const press = update.callback_query
    const message = press?.message
    // Only presses in the user's own chat; anyone can find a bot and write to it
    if (!press || !message || String(message.chat.id) !== settings.telegram.chatId) return
    const { botToken } = settings.telegram
    const action = parseCallback(press.data)
    if (!action) return void (await answerCallback(botToken, press.id, ''))
    const id = Object.keys(await getJobs()).find((jobId) => jobKey(jobId) === action.key)
    const [job] = id ? await setStatuses([id], action.status) : []
    if (!job) return void (await answerCallback(botToken, press.id, t.telegram.gone))
    await answerCallback(botToken, press.id, t.telegram.done[action.status as 'saved' | 'applied' | 'hidden'])
    await updateKeyboard(botToken, message.chat.id, message.message_id, job)
}

let polling = false

/**
 * The buttons under Telegram jobs: Telegram can't reach an extension, so it asks for presses itself, by long polling
 * (each request waits up to 25s and returns as soon as there's a press), as long as Telegram is set up. That keeps the
 * worker running while the browser is open (keepAlive). Presses made while it's closed wait at Telegram for 24 hours
 * and are applied on the next start. If Chrome stops the worker anyway, POLL_ALARM starts this again within a minute
 */
async function pollTelegram(): Promise<void> {
    if (polling) return
    polling = true
    const release = keepAlive()
    try {
        for (;;) {
            const settings = await getSettings()
            if (!telegramReady(settings)) break
            applyLocale(settings)
            const { botToken } = settings.telegram
            const bot = botToken.split(':')[0]
            let updates: TelegramUpdate[]
            try {
                updates = await getUpdates(botToken, await telegramOffset(bot))
            } catch {
                // Offline, a wrong token, or another getUpdates (the options page's «Знайти chat id»): wait
                await new Promise((r) => setTimeout(r, 30_000))
                continue
            }
            for (const update of updates) {
                await handleUpdate(update, settings).catch(() => undefined)
                await chrome.storage.local.set({ tgOffset: { bot, offset: update.update_id + 1 } })
            }
        }
    } finally {
        release()
        polling = false
    }
}

/** A hung request would hold the refresh (and every later one) until Chrome kills the worker */
const FETCH_TIMEOUT = 30_000

/** Before retrying a request that got no response or timed out */
const RETRY_PAUSE = 5000

/** How long a refresh waits for the network to come back, in 1s checks */
const ONLINE_WAIT_CHECKS = 60

/**
 * An alarm missed while the computer slept fires right on wake, often before Wi-Fi or a VPN is up. Wait (at most a
 * minute) while the browser says it's offline; then the requests go anyway and their errors are logged as usual.
 * `navigator.onLine` false is reliable, true only means some network interface is up, hence the retry in fetchFeed.
 */
async function waitOnline(): Promise<void> {
    for (let i = 0; i < ONLINE_WAIT_CHECKS && navigator.onLine === false; i++)
        await new Promise((r) => setTimeout(r, 1000))
}

/** No response at all ("Failed to fetch"), or none within FETCH_TIMEOUT (the request or reading its body) */
const isNetworkError = (e: unknown) =>
    e instanceof TypeError || (e as { name?: string } | null)?.name === 'TimeoutError' // a DOMException

/**
 * A feed's text, fetched once more after a network error or a timeout: right after wake from sleep the browser may
 * say it's online while requests are refused or hang until the timeout. An HTTP error (the site answered) isn't
 * retried.
 */
async function fetchFeed(url: string): Promise<string> {
    const get = async () => {
        const res = await fetch(url, {
            credentials: 'omit',
            cache: 'no-store',
            signal: AbortSignal.timeout(FETCH_TIMEOUT),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.text()
    }
    try {
        return await get()
    } catch (e) {
        if (!isNetworkError(e)) throw e
        await new Promise((r) => setTimeout(r, RETRY_PAUSE))
        await waitOnline()
        return get()
    }
}

async function updateBadge(): Promise<void> {
    const [jobs, settings] = await Promise.all([getJobs(), getSettings()])
    const n = Object.values(jobs).filter((j) => j.status === 'new' && isRelevant(j, settings)).length
    // Paused: a pause sign on red instead of the count, so a search left off isn't forgotten (the report has the count)
    const paused = await getPaused()
    applyLocale(settings)
    await chrome.action.setBadgeText({ text: paused ? '❚❚' : n ? String(n) : '' })
    await chrome.action.setBadgeBackgroundColor({ color: paused ? '#c62828' : '#2f7d4f' })
    await chrome.action.setTitle({ title: paused ? t.common.pausedTitle : chrome.i18n.getMessage('actionTitle') })
}

const PAGE_CHECKS_PER_RUN = 20

/** Read details the RSS lacks (see core/jobPage.ts) from job pages: a few fresh jobs per run, each page once. */
async function checkJobPages(jobs: Record<string, Job>, settings: Settings): Promise<void> {
    const queue = Object.values(jobs)
        .filter((j) => needsPageCheck(j, settings))
        .sort((a, b) => (b.publishedAt ?? b.firstSeen).localeCompare(a.publishedAt ?? a.firstSeen))
        .slice(0, PAGE_CHECKS_PER_RUN)
    for (const job of queue) {
        try {
            const res = await fetch(job.url, { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT) })
            if (!res.ok) continue // e.g. rate limited: retry next run
            const posting = parseJobPosting(await res.text())
            job.company = posting?.company ?? ''
            if (posting?.remote) job.description = withRemote(job.description) // rescored with the others at the end
            job.pageChecked = true
        } catch {
            // network error: retry next run
        }
        await new Promise((r) => setTimeout(r, 700))
    }
}

/**
 * After an update: fix patterns in rules generated by an older version, join copies an older version stored apart
 * (one posting under two slugs: the applied copy takes the other in at once, not on the next refresh), and rescore so
 * stored jobs get new fields
 */
async function upgradeAndRescore(): Promise<void> {
    let settings = await getSettings()
    applyLocale(settings)
    const rules = upgradeRules(settings.rules)
    if (rules) {
        settings = { ...settings, rules }
        await saveSettings(settings)
    }
    await writeJobs(async () => {
        const jobs = await getJobs()
        prune(jobs, settings.sources)
        dropOffStack(jobs, settings.rules)
        mergeDuplicates(jobs)
        closeStale(jobs) // jobs applied to before stages existed start waiting now
        rescoreAll(jobs, settings)
        await saveJobs(jobs)
    })
    await updateBadge()
}

let running: Promise<RunLog> | null = null

/** Between two companies' boards: three APIs made for this, still asked one at a time */
const COMPANY_PAUSE = 500

/**
 * The followed companies' boards (core/companies.ts), one request each, merged under the companies' source; one line
 * in the run's log for all of them, naming the ones that didn't answer. Null while the companies are off. Without the
 * browser's permission for the three APIs (optional, asked for on the Sources tab) it says so instead of asking
 */
async function fetchCompanies(
    jobs: Record<string, Job>,
    settings: Settings,
): Promise<{ added: string[]; changed: string[]; result: RunLog['results'][number] } | null> {
    const companies = followedCompanies(settings)
    if (!companies.length) return null
    const line = { sourceId: COMPANIES_SOURCE_ID, name: t.companies.sourceName }
    // Each service on its own: one added by an update isn't allowed until the user grants it on the Sources tab
    const services = [...new Set(companies.map((c) => c.ats))]
    const allowed = new Set<Ats>()
    for (const ats of services) if (await chrome.permissions.contains({ origins: [ATS_ORIGINS[ats]] })) allowed.add(ats)
    const missing = services.filter((ats) => !allowed.has(ats)).map((ats) => ATS_LABELS[ats])
    const asked = companies.filter((c) => allowed.has(c.ats))
    const added: string[] = []
    const changed: string[] = []
    const failed: string[] = []
    let count = 0
    for (const company of asked) {
        try {
            const merged = mergeCompany(
                jobs,
                company,
                readBody(company.ats, await fetchFeed(companyApiUrl(company))),
                settings,
            )
            added.push(...merged.added.map((j) => j.id))
            changed.push(...merged.changed.map((j) => j.id))
            count += merged.count
        } catch {
            failed.push(company.name)
        }
        await new Promise((r) => setTimeout(r, COMPANY_PAUSE))
    }
    const errors = [
        ...(missing.length ? [t.companies.noPermission(missing.join(', '))] : []),
        ...(failed.length ? [t.companies.failed(failed.join(', '))] : []),
    ]
    const ok = asked.length > 0 && failed.length < asked.length
    return { added, changed, result: { ...line, ok, count, ...(errors.length && { error: errors.join('; ') }) } }
}

async function refresh(): Promise<RunLog> {
    editsDuringRefresh.length = 0
    const settings = await getSettings()
    applyLocale(settings)
    const jobs = await getJobs()
    const log: RunLog = { at: new Date().toISOString(), results: [], newRelevant: 0 }
    await saveRunStarted(log.at) // a run that never saves shows in diagnostics

    const addedIds: string[] = []
    const changedIds = new Set<string>()
    await waitOnline()
    // The pages refuse to save more; settings from before that limit are cut here
    for (const src of settings.sources.filter((s) => s.enabled).slice(0, MAX_SOURCES)) {
        try {
            const xml = await fetchFeed(src.url)
            const { added, changed, count } = mergeFeed(jobs, xml, src.id, settings)
            addedIds.push(...added.map((j) => j.id))
            for (const j of changed) changedIds.add(j.id)
            log.results.push({ sourceId: src.id, name: src.name, ok: true, count })
            if (count === 0) log.results[log.results.length - 1].error = t.run.emptyFeed
        } catch (e) {
            log.results.push({ sourceId: src.id, name: src.name, ok: false, count: 0, error: String(e) })
        }
        await new Promise((r) => setTimeout(r, 1500)) // be polite to the sites
    }
    const fromCompanies = await fetchCompanies(jobs, settings)
    if (fromCompanies) {
        addedIds.push(...fromCompanies.added)
        for (const id of fromCompanies.changed) changedIds.add(id)
        log.results.push(fromCompanies.result)
    }

    await checkJobPages(jobs, settings)
    // Companies found on job pages can reveal copies across sites; a merged-away copy isn't news
    const merged = new Set(mergeDuplicates(jobs))
    let relevant: Job[] = []
    await writeJobs(async () => {
        // What changed while this ran: statuses, stages and notes set in the report, settings saved (rules, sources)
        for (const edit of editsDuringRefresh) edit(jobs, changedIds)
        editsDuringRefresh.length = 0
        closeStale(jobs)
        const latest = await getSettings()
        applyLocale(latest)
        prune(jobs, latest.sources)
        dropOffStack(jobs, latest.rules)
        rescoreAll(jobs, latest)
        // Decided on the final scores: a job page can change one (Djinni's remote flag)
        relevant = addedIds
            .filter((id) => !merged.has(id))
            .map((id) => jobs[id])
            .filter((j) => j && isRelevant(j, latest))
        log.newRelevant = relevant.length
        await saveJobs(jobs)
    })
    await saveLastRun(log)
    await updateBadge()

    try {
        await sendJobs(relevant, settings)
    } catch (e) {
        log.results.push({ sourceId: 'telegram', name: 'Telegram', ok: false, count: 0, error: String(e) })
        await saveLastRun(log)
    }

    if (settings.notify && log.newRelevant > 0) {
        chrome.notifications.create({
            type: 'basic',
            iconUrl: 'icon.png',
            title: 'IT Job Radar',
            message: t.notify.newJobs(log.newRelevant),
        })
    }
    return log
}

function refreshOnce(): Promise<RunLog> {
    if (running) return running
    const release = keepAlive()
    running = refresh().finally(() => {
        release()
        running = null
    })
    return running
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
    void schedule()
    // First install: set up filters from the user's CV instead of the built-in defaults
    if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
        void chrome.tabs.create({ url: chrome.runtime.getURL('onboarding.html') })
    }
    if (reason === chrome.runtime.OnInstalledReason.UPDATE) void upgradeAndRescore()
})
chrome.runtime.onStartup.addListener(() => {
    void schedule()
    void updateBadge() // the badge isn't kept across browser restarts
})
chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) void refreshOnce()
    if (a.name === POLL_ALARM) void pollTelegram()
})
// Any wake of the worker (an alarm, a message, the browser starting) resumes the Telegram polling
void pollTelegram()
chrome.notifications.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('report.html') }))

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'refresh') {
        refreshOnce().then(reply)
        return true
    }
    if (msg?.type === 'set-paused') {
        ;(async () => {
            await savePaused(msg.paused === true)
            await schedule()
            await updateBadge()
            reply({ ok: true })
        })()
        return true
    }
    if (msg?.type === 'settings-changed') {
        ;(async () => {
            // A refresh in flight would write the dropped jobs back when it ends (rules and sources it re-reads itself)
            if (msg.reset) await running
            await writeJobs(async () => {
                const [jobs, settings] = await Promise.all([getJobs(), getSettings()])
                applyLocale(settings) // a new language: the score reasons are made again in it
                if (msg.reset) resetJobs(jobs)
                prune(jobs, settings.sources) // a removed source takes its jobs with it
                dropOffStack(jobs, settings.rules) // and new rules, the company jobs off the stack
                rescoreAll(jobs, settings)
                await saveJobs(jobs)
            })
            await schedule()
            await updateBadge()
            reply({ ok: true })
        })()
        return true
    }
    if (msg?.type === 'telegram-test') {
        getSettings()
            .then((settings) => {
                applyLocale(settings)
                return sendTest(settings)
            })
            .then(
                () => reply({ ok: true }),
                (e) => reply({ ok: false, error: String(e) }),
            )
        return true
    }
    // A status set in the report (one job, or «Позначити переглянутими» for many): saved now, kept by a running refresh
    if (msg?.type === 'set-status') {
        const { ids, status } = msg as { ids: string[]; status: JobStatus }
        void setStatuses(ids, status).then(() => reply({ ok: true }))
        return true
    }
    // An applied job's stage or note, from the report: saved now, kept by a running refresh
    if (msg?.type === 'set-stage' || msg?.type === 'set-note') {
        const { id, stage, note } = msg as { id: string; stage?: Stage; note?: string }
        const now = new Date()
        void editJobs((jobs) => {
            const job = jobs[id]
            if (!job) return []
            if (msg.type === 'set-stage') setStage(job, stage!, now)
            else if (note?.trim()) job.note = note.trim()
            else delete job.note
            return [job]
        }).then(() => reply({ ok: true }))
        return true
    }
    // A backup file from the options page: its settings replace the current ones, its saved and applied jobs are added
    if (msg?.type === 'import') {
        ;(async () => {
            await running // its final write would drop the imported jobs of sources it didn't know
            const imported = msg.settings as Settings
            // A backup has no bot token (see core/backup): the one set here stays
            const { botToken } = (await getSettings()).telegram
            const settings = {
                ...imported,
                rules: upgradeRules(imported.rules) ?? imported.rules,
                telegram: { ...imported.telegram, botToken },
            }
            await saveSettings(settings)
            applyLocale(settings)
            await writeJobs(async () => {
                const jobs = await getJobs()
                importJobs(jobs, msg.jobs as Job[])
                prune(jobs, settings.sources)
                rescoreAll(jobs, settings)
                await saveJobs(jobs)
            })
            await schedule()
            await updateBadge()
            reply({ ok: true })
        })()
        return true
    }
    // A job the user saved from the popup (a page in their tab): a new job a running refresh doesn't know, so wait for it
    if (msg?.type === 'add-job') {
        ;(async () => {
            await running
            const job = await writeJobs(async () => {
                const jobs = await getJobs()
                const added = addPageJob(jobs, msg.job as Job)
                await saveJobs(jobs)
                return added
            })
            await updateBadge()
            reply({ ok: true, job })
        })()
        return true
    }
})
