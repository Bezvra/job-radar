import assert from 'node:assert/strict'
import { test } from 'node:test'
import { importJobs, makeBackup, readBackup } from '../src/core/backup'
import { addPageJob, mergeDuplicates } from '../src/core/collect'
import { closeStale, setStage, setStatus, STALE_DAYS, stageOf } from '../src/core/stages'
import type { Job } from '../src/core/types'
import { NOW, SETTINGS } from './fixtures'

const DAY = 86_400_000
const daysLater = (n: number) => new Date(NOW.getTime() + n * DAY)

const job = (id: string, more: Partial<Job> = {}): Job => ({
    id,
    title: 'Senior React Developer',
    company: 'Acme',
    url: id,
    description: 'React',
    publishedAt: null,
    sourceIds: [],
    firstSeen: NOW.toISOString(),
    score: 60,
    reasons: [],
    status: 'seen',
    ...more,
})

test('stages: «Подав» starts them, the same status keeps them, leaving it drops them but not the note', () => {
    const j = job('https://djinni.co/jobs/1-react')
    setStatus(j, 'applied', NOW)
    assert.equal(j.appliedAt, NOW.toISOString())
    assert.equal(stageOf(j), 'waiting')
    assert.deepEqual(j.stages, [{ stage: 'waiting', at: NOW.toISOString() }])

    setStatus(j, 'applied', daysLater(3)) // a click on the changed mark: the same status
    assert.equal(j.appliedAt, NOW.toISOString(), 'still applied on the first day')

    assert.equal(setStage(j, 'process', daysLater(5)), true)
    assert.equal(setStage(j, 'process', daysLater(6)), false, 'there already')
    assert.deepEqual(
        j.stages!.map((e) => e.stage),
        ['waiting', 'process'],
    )

    j.note = 'Call with HR'
    setStatus(j, 'saved', daysLater(7)) // «Повернути до збережених»: a mistaken «Подав»
    assert.equal(j.stage, undefined)
    assert.equal(j.stages, undefined)
    assert.equal(j.appliedAt, undefined)
    assert.equal(j.note, 'Call with HR')
    assert.equal(setStage(j, 'offer', daysLater(8)), false, 'only applied jobs have stages')
})

test(`stages: no answer in ${STALE_DAYS} days closes a waiting job; a process is never closed`, () => {
    const waiting = job('a')
    const inProcess = job('b')
    setStatus(waiting, 'applied', NOW)
    setStatus(inProcess, 'applied', NOW)
    setStage(inProcess, 'process', daysLater(1))
    // Applied to before stages existed: the day it appeared counts as the day it was applied to
    const old = job('c', { status: 'applied', firstSeen: daysLater(-1).toISOString() })
    const jobs = { a: waiting, b: inProcess, c: old }

    assert.deepEqual(closeStale(jobs, daysLater(STALE_DAYS - 2)), [])
    assert.equal(stageOf(old), 'waiting')
    assert.equal(old.appliedAt, old.firstSeen)
    assert.deepEqual(old.stages, [{ stage: 'waiting', at: old.firstSeen }])

    assert.deepEqual(closeStale(jobs, daysLater(STALE_DAYS - 1)), [old], 'its month is up a day earlier')
    assert.deepEqual(closeStale(jobs, daysLater(STALE_DAYS)), [waiting])
    assert.equal(stageOf(waiting), 'rejected')
    assert.deepEqual(waiting.stages!.at(-1), { stage: 'rejected', at: daysLater(STALE_DAYS).toISOString(), auto: true })
    assert.equal(stageOf(inProcess), 'process', 'a long process is not a silence')
    assert.equal(waiting.status, 'applied', 'still among the applied')
    assert.deepEqual(closeStale(jobs, daysLater(STALE_DAYS * 3)), [], 'closed once')
})

test('stages: the popup, merged copies and backups keep them', () => {
    // Saved as applied from the popup
    const jobs: Record<string, Job> = {}
    const page = addPageJob(jobs, job('https://www.linkedin.com/jobs/view/1', { status: 'applied' }))
    assert.equal(stageOf(page), 'waiting')
    assert.ok(page.appliedAt)

    // One posting stored twice: the applied copy's stages and both notes survive
    const first = job('https://djinni.co/jobs/857600-a', { note: 'Seen on DOU too' })
    const second = job('https://djinni.co/jobs/857600-b', { firstSeen: daysLater(1).toISOString() })
    setStatus(second, 'applied', NOW)
    setStage(second, 'process', daysLater(2))
    second.note = 'Call on Friday'
    const merged = { [first.id]: first, [second.id]: second }
    mergeDuplicates(merged)
    const kept = merged[first.id]
    assert.equal(kept.status, 'applied')
    assert.equal(stageOf(kept), 'process')
    assert.equal(kept.note, 'Seen on DOU too\n\nCall on Friday')

    // Through a backup file: the stage, its history and the note come back
    const restored = readBackup(JSON.stringify(makeBackup(SETTINGS, merged, '0.5.0', NOW)))!
    const target: Record<string, Job> = { [first.id]: job(first.id, { status: 'saved' }) }
    importJobs(target, restored.jobs)
    assert.equal(target[first.id].status, 'applied')
    assert.equal(stageOf(target[first.id]), 'process')
    assert.deepEqual(target[first.id].stages, kept.stages)
    assert.equal(target[first.id].note, kept.note)
})
