import type { Job, JobStatus, Stage } from './types'

/**
 * What happens to a job after «Подав»: it waits for an answer, gets into the process (calls, interviews, a test task:
 * one stage, since every company has its own steps), and ends with an offer or a rejection. The status stays
 * `applied` throughout, so pruning, backups and Telegram treat it as before; the stage, its history and the user's
 * note ride along on the job
 */
export const STAGES: Stage[] = ['waiting', 'process', 'offer', 'rejected']

/** No answer this many days after applying: closed as rejected, by the extension */
export const STALE_DAYS = 30

const DAY = 86_400_000

export const stageOf = (job: Job): Stage => job.stage ?? 'waiting'

/** Since when the job is at its stage: the last entry of its history */
export const stageSince = (job: Job): string | undefined => job.stages?.at(-1)?.at ?? job.appliedAt

/**
 * Set a status the way the user does (the report, Telegram, the popup). Becoming applied starts the stages; leaving
 * applied («Повернути до збережених», hiding) drops them, as a mistaken «Подав» would otherwise linger. The note stays
 */
export function setStatus(job: Job, status: JobStatus, now = new Date()): void {
    const was = job.status
    job.status = status
    if (status === 'applied' && was !== 'applied') {
        job.appliedAt = now.toISOString()
        job.stage = 'waiting'
        job.stages = [{ stage: 'waiting', at: job.appliedAt }]
    } else if (status !== 'applied' && was === 'applied') {
        delete job.appliedAt
        delete job.stage
        delete job.stages
    }
}

/** Move an applied job to another stage, adding it to the history. False if it isn't applied or is there already */
export function setStage(job: Job, stage: Stage, now = new Date(), auto = false): boolean {
    if (job.status !== 'applied' || stageOf(job) === stage) return false
    job.stage = stage
    job.stages = [...(job.stages ?? []), { stage, at: now.toISOString(), ...(auto ? { auto } : {}) }]
    return true
}

/**
 * Close applied jobs still waiting STALE_DAYS after they started waiting, as rejected by the extension. Only
 * `waiting`: a process can take longer than a month. A job applied to before stages existed (or put among the applied
 * some other way) gets its stages first, the day it appeared taken as the day it was applied to. Returns the jobs closed
 */
export function closeStale(jobs: Record<string, Job>, now = new Date()): Job[] {
    const closed: Job[] = []
    for (const job of Object.values(jobs)) {
        if (job.status !== 'applied') continue
        if (!job.stages?.length) {
            job.appliedAt ??= job.firstSeen
            const stage = stageOf(job)
            job.stage = stage
            job.stages = [{ stage: 'waiting', at: job.appliedAt }]
            if (stage !== 'waiting') job.stages.push({ stage, at: now.toISOString() })
        }
        const since = Date.parse(stageSince(job)!)
        if (
            stageOf(job) === 'waiting' &&
            now.getTime() - since >= STALE_DAYS * DAY &&
            setStage(job, 'rejected', now, true)
        )
            closed.push(job)
    }
    return closed
}

/** Two copies of one job join (see mergeDuplicates): the applied one's stages win, the notes are both kept */
export function joinStages(kept: Job, other: Job): void {
    if (other.status === 'applied' && kept.status !== 'applied') {
        for (const key of ['appliedAt', 'stage', 'stages'] as const) {
            if (other[key] === undefined) delete kept[key]
            else Object.assign(kept, { [key]: other[key] })
        }
    }
    const notes = [kept.note, other.note].filter((n): n is string => !!n?.trim())
    if (notes.length) kept.note = [...new Set(notes)].join('\n\n')
}
