import { useEffect, useRef, useState } from 'preact/hooks'
import { diffLines } from '../../core/diff'
import type { Job, JobStatus, Settings } from '../../core/types'
import { t } from '../../i18n'
import { ago, platformLabel } from '../utils'
import {
    JobChips,
    JobMeta,
    previousScore,
    scoreLevel,
    sendNote,
    StageHistory,
    StageLine,
    StatusButtons,
} from './JobParts'

interface Props {
    job: Job
    settings: Settings
    /** Open on «What changed» (a job marked changed) rather than the text */
    startWithChanges: boolean
    onStatus: (job: Job, status: JobStatus) => void
    onClose: () => void
}

/** What the site changed: the old title, then the text's removed and added lines among the unchanged ones */
function Changes({
    job,
    previous,
    settings,
}: {
    job: Job
    previous: NonNullable<Job['previous']>
    settings: Settings
}) {
    const lines = diffLines(previous.description, job.description)
    const scoreWas = previousScore(job, settings) ?? job.score
    return (
        <div class="job-dialog-text">
            <p class="score-was">
                {scoreWas === job.score ? t.jobDialog.sameScore(job.score) : t.jobDialog.scoreWas(scoreWas, job.score)}
            </p>
            {previous.title !== job.title && (
                <p class="title-was">
                    {t.jobDialog.titleWas}: <s>{previous.title}</s>
                </p>
            )}
            {lines.some((l) => l.type !== 'same') ? (
                lines.map((l, i) => (
                    <div key={i} class={`diff ${l.type}`}>
                        {l.type === 'added' ? '+ ' : l.type === 'removed' ? '− ' : ''}
                        {l.text}
                    </div>
                ))
            ) : (
                <p class="hint">{t.jobDialog.sameText}</p>
            )}
        </div>
    )
}

/** A job in full: the whole text, and what the site last changed in it */
export function JobDialog({ job, settings, startWithChanges, onStatus, onClose }: Props) {
    const ref = useRef<HTMLDialogElement>(null)
    const [changes, setChanges] = useState(startWithChanges && !!job.previous)
    // The note is the user's draft until it leaves the field or the dialog closes (storage changes re-render the job)
    const [note, setNote] = useState(job.note ?? '')
    const saveNote = () => {
        if (note.trim() !== (job.note ?? '')) void sendNote(job, note)
    }
    useEffect(() => ref.current?.showModal(), [])
    const close = () => ref.current?.close()

    return (
        // Clicking the backdrop lands on the dialog itself and closes it; Esc fires `close` natively
        <dialog
            ref={ref}
            class="job-dialog"
            onClose={() => {
                saveNote()
                onClose()
            }}
            onClick={(e) => e.target === e.currentTarget && close()}
        >
            <div class="job-dialog-body">
                <div class="job-dialog-head">
                    <div class={`score ${scoreLevel(job, settings)}`} title={t.common.score}>
                        {job.score}
                    </div>
                    <div>
                        <a class="title" href={job.url} target="_blank" rel="noopener">
                            {job.title}
                        </a>
                        <JobMeta job={job} settings={settings} />
                    </div>
                </div>
                <JobChips job={job} />
                {job.status === 'applied' && (
                    <div class="job-dialog-stage">
                        <StageLine job={job} />
                        <StageHistory job={job} />
                    </div>
                )}
                <textarea
                    class="note"
                    aria-label={t.stages.note}
                    placeholder={`${t.stages.note}: ${t.stages.notePlaceholder}`}
                    rows={note ? 3 : 1}
                    value={note}
                    onInput={(e) => setNote(e.currentTarget.value)}
                    onBlur={saveNote}
                />
                {job.previous && (
                    <div class="segmented" role="group">
                        <button aria-pressed={!changes} onClick={() => setChanges(false)}>
                            {t.jobDialog.text}
                        </button>
                        <button aria-pressed={changes} onClick={() => setChanges(true)}>
                            {t.jobDialog.changes(ago(job.previous.changedAt))}
                        </button>
                    </div>
                )}
                {changes && job.previous ? (
                    <Changes job={job} previous={job.previous} settings={settings} />
                ) : (
                    <div class="job-dialog-text">{job.description}</div>
                )}
                <div class="actions">
                    {[job.url, ...(job.alternates ?? [])].map((url) => (
                        <a key={url} class="btn" href={url} target="_blank" rel="noopener">
                            {platformLabel(url)} ↗
                        </a>
                    ))}
                    <StatusButtons
                        job={job}
                        onStatus={(j, status) => {
                            onStatus(j, status)
                            close()
                        }}
                    />
                    <button class="close" onClick={close}>
                        {t.jobDialog.close}
                    </button>
                </div>
            </div>
        </dialog>
    )
}
