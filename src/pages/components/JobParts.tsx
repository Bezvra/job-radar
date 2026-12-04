import { Fragment } from 'preact'
import { belowMinSalary, formatSalary } from '../../core/salary'
import { scoreJob } from '../../core/scoring'
import { STAGES, STALE_DAYS, stageOf, stageSince } from '../../core/stages'
import type { Job, JobStatus, Settings, Stage } from '../../core/types'
import { t } from '../../i18n'
import { ago, formatWeight, PLATFORMS, platformLabel, platformsOf, sourceNames } from '../utils'

/** Parts a job's card and its dialog share */

interface Props {
    job: Job
    settings: Settings
    onStatus: (job: Job, status: JobStatus) => void
}

export const scoreLevel = (job: Job, settings: Settings) =>
    job.score >= settings.applyThreshold ? 'good' : job.score >= settings.hideBelow ? 'mid' : 'bad'

/** What the version before the last change scores under today's rules (so a rules change doesn't skew the comparison) */
export const previousScore = (job: Job, settings: Settings) =>
    job.previous && scoreJob(job.previous.title, job.previous.description, settings.rules, settings).score

/** Company · salary · when · where: the line under the title */
export function JobMeta({ job, settings }: Omit<Props, 'onStatus'>) {
    const underpaid = belowMinSalary(job.salary, settings.minSalary)
    const platforms = platformsOf(job, settings)
    const meta = [
        job.company,
        job.salary && (
            <span
                class={`salary${underpaid ? ' low' : ''}`}
                title={underpaid ? t.card.underpaid(settings.minSalary) : t.card.salary}
            >
                {formatSalary(job.salary)}
            </span>
        ),
        ago(job.publishedAt ?? job.firstSeen),
        platforms.length
            ? platforms.map((id) => PLATFORMS.find((p) => p.id === id)!.label).join(' / ')
            : // Saved from the popup: no source, so the site it's on
              sourceNames(job, settings) || platformLabel(job.url),
    ].filter(Boolean)
    return (
        <div class="meta">
            {meta.map((part, i) => (
                <Fragment key={i}>
                    {i > 0 && ' · '}
                    {part}
                </Fragment>
            ))}
        </div>
    )
}

/** The score's reasons, then the techs that don't affect it */
export function JobChips({ job }: { job: Job }) {
    return (
        <div class="chips">
            {job.reasons.map((r) => (
                <span key={r.label} class={`chip ${r.weight >= 0 ? 'pos' : 'neg'}`}>
                    {formatWeight(r.weight)} {r.label}
                </span>
            ))}
            {job.neutral?.map((name) => (
                <span key={name} class="chip neutral" title={t.common.neutralTech}>
                    {name}
                </span>
            ))}
        </div>
    )
}

/** Save / applied / hide (or restore), without the current status */
export function StatusButtons({ job, onStatus }: Pick<Props, 'job' | 'onStatus'>) {
    return (
        <>
            {/* Once applied, saving it means undoing «Подав» (a click by mistake), so the button says so */}
            {job.status !== 'saved' && (
                <button onClick={() => onStatus(job, 'saved')}>
                    {job.status === 'applied' ? t.common.backToSaved : t.common.save}
                </button>
            )}
            {job.status !== 'applied' && <button onClick={() => onStatus(job, 'applied')}>{t.common.applied}</button>}
            {job.status !== 'hidden' ? (
                <button onClick={() => onStatus(job, 'hidden')}>{t.common.hide}</button>
            ) : (
                <button onClick={() => onStatus(job, 'seen')}>{t.common.restore}</button>
            )}
        </>
    )
}

const shortDate = (iso: string) => t.date(iso)

/** The worker saves it (a running refresh keeps it); the card updates from the storage change */
const sendStage = (job: Job, stage: Stage) => chrome.runtime.sendMessage({ type: 'set-stage', id: job.id, stage })
export const sendNote = (job: Job, note: string) => chrome.runtime.sendMessage({ type: 'set-note', id: job.id, note })

/** An applied job's stage to pick, when it applied and since when it is at that stage */
export function StageLine({ job }: { job: Job }) {
    const stage = stageOf(job)
    const since = stageSince(job)
    const last = job.stages?.at(-1)
    const waitedDays = since ? Math.floor((Date.now() - Date.parse(since)) / 86_400_000) : 0
    // Each date says what it is: when they applied, then how long they wait, or when the status last changed
    const dates = [
        job.appliedAt && t.stages.applied(shortDate(job.appliedAt)),
        stage === 'waiting'
            ? waitedDays > 0 && t.stages.waiting(waitedDays)
            : since && (last?.auto ? t.stages.closedOn(shortDate(since)) : t.stages.changedOn(shortDate(since))),
    ].filter(Boolean)
    return (
        <label class="stage-line">
            <span class="stage-label">{t.stages.status}:</span>
            <select
                class={`stage stage-${stage}`}
                aria-label={t.stages.label}
                value={stage}
                onChange={(e) => void sendStage(job, e.currentTarget.value as Stage)}
            >
                {STAGES.map((s) => (
                    <option key={s} value={s}>
                        {t.stages.names[s]}
                    </option>
                ))}
            </select>
            {dates.length > 0 && (
                <span class="meta" title={stage === 'waiting' ? t.stages.autoClose(STALE_DAYS) : undefined}>
                    {dates.join(' · ')}
                </span>
            )}
        </label>
    )
}

/** Every stage the job went through: «Подав 1.12 → В процесі 5.12 → Відмова 15.12 (без відповіді 30 днів)» */
export function StageHistory({ job }: { job: Job }) {
    if (!job.stages?.length) return null
    return (
        <p class="stage-history">
            {t.stages.history}:{' '}
            {job.stages.map((e, i) => (
                <Fragment key={i}>
                    {i > 0 && ' → '}
                    <span class={`stage-${e.stage}`}>
                        {i === 0 ? t.stages.appliedEntry : t.stages.names[e.stage]}
                    </span>{' '}
                    {shortDate(e.at)}
                    {e.auto && ` (${t.stages.auto(STALE_DAYS)})`}
                </Fragment>
            ))}
        </p>
    )
}
