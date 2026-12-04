export interface DiffLine {
    type: 'same' | 'added' | 'removed'
    text: string
}

/**
 * Line by line, what turned `before` into `after` (a longest common subsequence; a job's text is a few hundred lines
 * at most). Blank lines and the spacing inside a line don't count as changes
 */
export function diffLines(before: string, after: string): DiffLine[] {
    const lines = (s: string) =>
        s
            .split('\n')
            .map((l) => l.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
    const a = lines(before)
    const b = lines(after)
    // common[i][j]: the longest common run of a[i..] and b[j..]
    const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
    for (let i = a.length - 1; i >= 0; i--)
        for (let j = b.length - 1; j >= 0; j--)
            common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
    const out: DiffLine[] = []
    let i = 0
    let j = 0
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            out.push({ type: 'same', text: a[i] })
            i++
            j++
        } else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) {
            // What went first, then what came instead
            out.push({ type: 'removed', text: a[i++] })
        } else {
            out.push({ type: 'added', text: b[j++] })
        }
    }
    return out
}
