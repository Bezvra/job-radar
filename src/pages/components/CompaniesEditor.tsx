import { useEffect, useState } from 'preact/hooks'
import { ATS_LABELS, COMPANIES, COMPANY_ORIGINS, companyFromUrl, companyKey } from '../../core/companies'
import type { Company, Settings } from '../../core/types'
import { t } from '../../i18n'

type Companies = Settings['companies']

interface Props {
    value: Companies
    onChange: (value: Companies) => void
}

/**
 * The «Сайти компаній» block on the Sources tab: the switch (asking for the three APIs' optional host permissions, which
 * needs the click itself), the built-in companies to switch off one by one, and companies added by a link to a job
 */
export function CompaniesEditor({ value, onChange }: Props) {
    const [link, setLink] = useState('')
    const [problem, setProblem] = useState('')
    // On, but without access to every service (one added in an update, or taken back in Chrome's settings)
    const [granted, setGranted] = useState(true)
    useEffect(() => void chrome.permissions.contains({ origins: COMPANY_ORIGINS }).then(setGranted), [])
    const grant = async () => {
        const ok = await chrome.permissions.request({ origins: COMPANY_ORIGINS })
        setGranted(ok)
        if (!ok) setProblem(t.companies.denied)
    }
    const all: Company[] = [...COMPANIES, ...value.added]
    const on = all.filter((c) => !value.off.includes(companyKey(c))).length

    const toggle = async (enabled: boolean) => {
        setProblem('')
        // Asked from the click: Chrome shows its prompt only in a user gesture
        if (enabled && !(await chrome.permissions.request({ origins: COMPANY_ORIGINS }))) {
            setProblem(t.companies.denied)
            return
        }
        if (enabled) setGranted(true)
        onChange({ ...value, enabled })
    }
    const switchCompany = (c: Company, followed: boolean) => {
        const key = companyKey(c)
        onChange({ ...value, off: followed ? value.off.filter((k) => k !== key) : [...value.off, key] })
    }
    const add = () => {
        const company = companyFromUrl(link)
        if (!company) return setProblem(t.companies.notRecognized)
        const known = all.find((c) => companyKey(c) === companyKey(company))
        if (known) return setProblem(t.companies.already(known.name))
        setProblem('')
        setLink('')
        onChange({ ...value, added: [...value.added, company] })
    }
    const remove = (c: Company) =>
        onChange({
            ...value,
            added: value.added.filter((a) => companyKey(a) !== companyKey(c)),
            off: value.off.filter((k) => k !== companyKey(c)),
        })

    const row = (c: Company, removable: boolean) => (
        <label key={companyKey(c)} class="company">
            <input
                type="checkbox"
                checked={!value.off.includes(companyKey(c))}
                onChange={(e) => switchCompany(c, e.currentTarget.checked)}
            />
            {c.name} <span class="hint">{ATS_LABELS[c.ats]}</span>
            {removable && (
                <button class="link" title={t.companies.remove} onClick={() => remove(c)}>
                    ×
                </button>
            )}
        </label>
    )

    return (
        <fieldset>
            <legend>{t.companies.title}</legend>
            <div class="hint">{t.companies.hint}</div>
            <label>
                <input
                    type="checkbox"
                    checked={value.enabled}
                    onChange={(e) => {
                        // Ticked only once allowed: until Chrome's prompt is answered (or if it's denied) it stays as it was
                        const wanted = e.currentTarget.checked
                        e.currentTarget.checked = value.enabled
                        void toggle(wanted)
                    }}
                />
                {t.companies.enable}
            </label>
            {!value.enabled && <div class="hint">{t.companies.permission}</div>}
            {value.enabled && !granted && (
                <div class="hint warn">
                    {t.companies.missingAccess} <button onClick={() => void grant()}>{t.companies.grant}</button>
                </div>
            )}
            {value.enabled && (
                <>
                    <div class="hint">{t.companies.count(on, all.length)}</div>
                    <div class="companies">{COMPANIES.map((c) => row(c, false))}</div>
                    {value.added.length > 0 && (
                        <>
                            <div class="hint">{t.companies.added}</div>
                            <div class="companies">{value.added.map((c) => row(c, true))}</div>
                        </>
                    )}
                    <div class="add-company">
                        <input
                            type="text"
                            aria-label={t.companies.addLabel}
                            placeholder={t.companies.addPlaceholder}
                            value={link}
                            onInput={(e) => setLink(e.currentTarget.value)}
                            onKeyDown={(e) => e.key === 'Enter' && add()}
                        />
                        <button onClick={add}>{t.companies.add}</button>
                    </div>
                </>
            )}
            {problem && <div class="hint warn">{problem}</div>}
        </fieldset>
    )
}
