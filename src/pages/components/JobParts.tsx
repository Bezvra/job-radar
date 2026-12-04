import { Fragment } from 'preact'
import { belowMinSalary, formatSalary } from '../../core/salary'
import { scoreJob } from '../../core/scoring'
import type { Job, JobStatus, Settings } from '../../core/types'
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
            {job.status !== 'saved' && <button onClick={() => onStatus(job, 'saved')}>{t.common.save}</button>}
            {job.status !== 'applied' && <button onClick={() => onStatus(job, 'applied')}>{t.common.applied}</button>}
            {job.status !== 'hidden' ? (
                <button onClick={() => onStatus(job, 'hidden')}>{t.common.hide}</button>
            ) : (
                <button onClick={() => onStatus(job, 'seen')}>{t.common.restore}</button>
            )}
        </>
    )
}
