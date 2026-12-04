/**
 * Djinni's workplace line among the job's details: «Тільки віддалено», «Офіс, Віддалена робота, Гібридний формат
 * роботи», «Тільки офіс». Ukrainian, since pages are fetched without cookies; English just in case
 */
const DJINNI_WORKPLACE = /<strong class="d-block font-weight-600">([^<]*)<\/strong>/
const REMOTE_WORKPLACE = /віддален|remote/i

/**
 * Details from a job page's schema.org JobPosting (JSON-LD). Djinni's RSS has no company and doesn't say whether a job
 * is remote, but its job pages do: `jobLocationType: TELECOMMUTE`, which Djinni leaves out when an office is offered
 * too, so its workplace line counts as well (the Blackthorn Vision job: «Офіс, Віддалена робота, …», no TELECOMMUTE)
 */
export function parseJobPosting(html: string): { company: string; remote: boolean } | null {
    const workplace = html.match(DJINNI_WORKPLACE)?.[1] ?? ''
    for (const [, json] of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
        try {
            const posting = [JSON.parse(json)].flat().find((d) => d?.['@type'] === 'JobPosting')
            const company = posting?.hiringOrganization?.name?.trim()
            const telecommute = [posting?.jobLocationType].flat().includes('TELECOMMUTE')
            if (company) return { company, remote: telecommute || REMOTE_WORKPLACE.test(workplace) }
        } catch {
            // malformed block, try the next one
        }
    }
    return null
}

const REMOTE_LINE = '\nRemote'

/**
 * The description with the page's remote flag as a last line, so the remote rule sees it. At the end, since the start
 * is where findSalary trusts a bare amount; added once
 */
export const withRemote = (description: string) =>
    description.endsWith(REMOTE_LINE) ? description : description + REMOTE_LINE
