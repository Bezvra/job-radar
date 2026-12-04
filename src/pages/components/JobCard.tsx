import { useState } from 'preact/hooks'
import type { Job, JobStatus, Settings } from '../../core/types'
import { t } from '../../i18n'
import { JobDialog } from './JobDialog'
import { JobChips, JobMeta, previousScore, scoreLevel, StageLine, StatusButtons } from './JobParts'
import { LinkChooser } from './LinkChooser'

interface Props {
    job: Job
    settings: Settings
    onStatus: (job: Job, status: JobStatus) => void
}

export function JobCard({ job, settings, onStatus }: Props) {
    const [choosing, setChoosing] = useState(false)
    const [details, setDetails] = useState(false)
    const urls = [job.url, ...(job.alternates ?? [])]
    const applied = job.status === 'applied'
    const scoreWas = job.changed ? previousScore(job, settings) : undefined
    // Opening the job or its details is seeing it, and its change: the same status takes the mark off (see set-status)
    const markSeen = () => {
        if (job.status === 'new') onStatus(job, 'seen')
        else if (job.changed) onStatus(job, job.status)
    }
    const openDetails = () => {
        setDetails(true)
        markSeen()
    }

    return (
        <article
            class={`job${job.changed ? ' is-changed' : job.status === 'new' ? ' is-new' : ''}${
                applied && job.stage === 'rejected' ? ' is-closed' : ''
            }`}
        >
            <div class={`score ${scoreLevel(job, settings)}`} title={t.common.score}>
                {job.score}
            </div>
            <div>
                <a
                    class="title"
                    href={job.url}
                    target="_blank"
                    rel="noopener"
                    onClick={(e) => {
                        // Several copies: ask which to open (Ctrl/Cmd-click still opens the first one directly)
                        if (urls.length > 1 && !e.ctrlKey && !e.metaKey) {
                            e.preventDefault()
                            setChoosing(true)
                        } else markSeen()
                    }}
                >
                    {job.title}
                </a>
                {choosing && (
                    <LinkChooser title={job.title} urls={urls} onOpen={markSeen} onClose={() => setChoosing(false)} />
                )}
                {job.changed ? (
                    <span class="changed-badge" title={t.card.changedTitle(job.previous?.title ?? job.title)}>
                        {t.card.changed}
                        {scoreWas !== undefined && scoreWas !== job.score && ` · ${scoreWas} → ${job.score}`}
                    </span>
                ) : (
                    job.status === 'new' && (
                        <span class="new-badge" title={t.card.newTitle}>
                            {t.card.new}
                        </span>
                    )
                )}
                <JobMeta job={job} settings={settings} />
                <JobChips job={job} />
                <div
                    class="desc"
                    role="button"
                    tabIndex={0}
                    title={t.card.showFull}
                    onClick={openDetails}
                    onKeyDown={(e) => e.key === 'Enter' && openDetails()}
                >
                    {job.description}
                </div>
                {applied && <StageLine job={job} />}
                {job.note && (
                    <div class="note-line" role="button" tabIndex={0} title={t.stages.note} onClick={openDetails}>
                        📝 {job.note.split('\n')[0]}
                    </div>
                )}
                <div class="actions">
                    <StatusButtons job={job} onStatus={onStatus} />
                    <button class="details" onClick={openDetails}>
                        {t.card.more}
                    </button>
                </div>
                {details && (
                    <JobDialog
                        job={job}
                        settings={settings}
                        startWithChanges={!!job.changed}
                        onStatus={onStatus}
                        onClose={() => setDetails(false)}
                    />
                )}
            </div>
        </article>
    )
}
