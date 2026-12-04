import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRules, cityPattern, type Profile, UNWANTED_WEIGHT, upgradeRules } from '../src/core/profile'
import { scoreJob } from '../src/core/scoring'
import { RULES } from './fixtures'

test('profile turns into rules: level, leads, formats, full stack', () => {
    const rules = buildRules({
        techs: [{ id: 'react', weight: 20 }],
        unwanted: ['angular'],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: true,
        staff: false,
        aiTools: false,
        noTimeTracker: false,
        languages: [],
        formats: { remote: true, hybrid: true, office: false, relocation: false },
        city: 'Одеса, Odesa',
        employment: 'full',
        companyType: 'product',
        fullstackAllowed: ['dotnet'],
    })
    const score = (title: string, desc = '') => scoreJob(title, desc, rules).score
    assert.ok(score('Senior React Developer', 'remote') > score('Junior React Developer', 'remote'))
    assert.ok(score('Tech Lead Frontend', 'React') > score('Team Lead Frontend', 'React'))
    assert.ok(
        score('Senior Full Stack (React + .NET)', 'remote') > score('Senior Full Stack (React + Python)', 'remote'),
    )
    assert.ok(rules.some((r) => r.label === 'Angular' && r.weight === UNWANTED_WEIGHT))
    assert.equal(cityPattern('Одеса, Odesa'), 'одес|odes')
    // One spelling is enough: the Latin one and the larger cities' older spellings come with it
    assert.equal(cityPattern('Одеса'), 'одес|odes')
    assert.equal(cityPattern('Odessa'), 'одес|odes')
    assert.equal(cityPattern('Київ'), 'київ|kyiv|kiev|києв|киев')
    assert.equal(cityPattern('Біла Церква'), 'біла церкв|bila tserkv')
    assert.equal(cityPattern('Ізмаїл'), 'ізмаї|izmai')
    assert.ok(score('Frontend', 'гібрид, офіс в Одесі') > score('Frontend', 'гібрид, офіс у Львові'))
    assert.ok(
        rules.some((r) => r.label === 'Лише офіс'),
        'office not selected',
    )
    assert.ok(score('Frontend', 'relocation required to Berlin') < score('Frontend', 'Berlin'), 'relocation not wanted')
    const relocate = buildRules({
        techs: [],
        unwanted: [],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: false,
        staff: false,
        aiTools: false,
        noTimeTracker: false,
        languages: [],
        formats: { remote: false, hybrid: false, office: true, relocation: true },
        city: '',
        employment: 'full',
        companyType: 'any',
        fullstackAllowed: [],
    })
    assert.ok(
        scoreJob('Frontend', 'relocation package to Berlin', relocate).score >
            scoreJob('Frontend', 'Berlin', relocate).score,
        'relocation wanted',
    )
    assert.ok(
        relocate.some((r) => r.label === 'Офіс' && r.weight > 0),
        'office shows up as a rule even without a city',
    )
    assert.ok(!relocate.some((r) => r.label === 'Лише офіс'))
})

test('office or hybrid elsewhere is penalized; Staff/Principal is its own choice', () => {
    const profile = {
        techs: [{ id: 'react', weight: 20 }],
        unwanted: [],
        direction: 'frontend' as const,
        level: 'senior' as const,
        teamLead: false,
        techLead: true,
        staff: false,
        aiTools: false,
        noTimeTracker: false,
        languages: [],
        formats: { remote: true, hybrid: true, office: false, relocation: false },
        city: 'Одеса, Odesa',
        employment: 'full' as const,
        companyType: 'any' as const,
        fullstackAllowed: null,
    }
    const rules = buildRules(profile)
    const score = (title: string, desc: string) => scoreJob(title, desc, rules).score
    assert.ok(
        score('Senior React Developer', 'Hybrid, Kyiv office') <
            score('Senior React Developer', 'Hybrid, Odesa office') - 20,
    )
    assert.equal(
        score('Senior React Developer', 'Remote or office in Kyiv'),
        score('Senior React Developer', 'Remote or office in Lviv'),
        'a remote option means the city does not matter',
    )
    // DOU adds «віддалено» to the location when remote is allowed, so a city alone there is an office or hybrid
    const lis = 'Локація: Київ\nОфіційне працевлаштування. React, Redux, Vite'
    const remoteOnly = buildRules({ ...profile, formats: { ...profile.formats, hybrid: false }, city: '' })
    const has = (desc: string, label: string, rules_ = rules) =>
        scoreJob('Middle Frontend Developer (React, TypeScript)', desc, rules_).reasons.some((r) => r.label === label)
    assert.ok(has(lis, 'Офіс/гібрид не в місті Одеса'))
    assert.ok(has(lis, 'Офіс/гібрид без віддаленки', remoteOnly))
    assert.ok(has('Локація: від $2000, Харків\nReact', 'Офіс/гібрид без віддаленки', remoteOnly))
    for (const desc of ['Локація: Київ, віддалено\nReact', 'Локація: $700–1250\nReact', 'Локація: від $1200\nReact'])
        assert.ok(!has(desc, 'Офіс/гібрид без віддаленки', remoteOnly), desc)
    assert.ok(!has('React\nЛокація: Київ', 'Офіс/гібрид без віддаленки', remoteOnly), 'only the line under the title')
    assert.ok(!has(lis, 'Офіс/гібрид не в місті Київ', buildRules({ ...profile, city: 'Київ' })), 'the user’s city')
    const saved = remoteOnly.map((r) =>
        r.label === 'Офіс/гібрид без віддаленки' ? { ...r, pattern: r.pattern.split(/\|\^/)[0] } : r,
    )
    assert.ok(!has(lis, 'Офіс/гібрид без віддаленки', saved))
    assert.ok(has(lis, 'Офіс/гібрид без віддаленки', upgradeRules(saved)!), 'saved rules learn it on update')

    assert.ok(score('Principal Frontend Engineer', 'React') < score('Tech Lead Frontend', 'React'), 'staff not chosen')
    assert.ok(
        scoreJob('Principal Frontend Engineer', 'React', buildRules({ ...profile, staff: true })).score >
            score('Principal Frontend Engineer', 'React'),
    )
})

test('a title without a level counts as middle unless 5+ years are required', () => {
    const rules = RULES
    const has = (title: string, desc = '') =>
        scoreJob(title, desc, rules).reasons.some((r) => r.label === 'Рівень не вказано (як Middle)')
    assert.ok(has('Frontend Developer', 'React, 3+ years'))
    assert.ok(!has('Frontend Developer', 'React, 5+ years of experience') && !has('Front-end розробник', 'від 6 років'))
    assert.ok(!has('Senior Frontend Developer') && !has('Tech Lead React') && !has('Principal Engineer'))
    assert.ok(!has('Middle Frontend Developer'), 'an explicit level is handled by its own rule')
    // Broad title-only rules must not mark every tech as "listed"
    const unlisted = scoreJob('Java Developer', '', rules, { unlistedTech: { title: -15, description: -8 } })
    assert.ok(unlisted.reasons.some((r) => r.label === 'Java — не у фільтрах'))
})

test('AI coding tools: a bonus only when the user wants them, not for building AI products', () => {
    const profile: Profile = {
        techs: [{ id: 'react', weight: 15 }],
        unwanted: [],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: false,
        staff: false,
        aiTools: true,
        noTimeTracker: false,
        languages: [],
        formats: { remote: true, hybrid: false, office: false, relocation: false },
        city: '',
        employment: 'full',
        companyType: 'any',
        fullstackAllowed: null,
    }
    const has = (desc: string, p = profile) =>
        scoreJob('Senior React Developer', desc, buildRules(p)).reasons.some((r) => r.label === 'AI-інструменти')
    assert.ok(has('We use Claude Code and Cursor every day'))
    assert.ok(has('AI-first team. React, TypeScript'))
    assert.ok(has('Experience with AI-assisted development tools'))
    assert.ok(has('Use AI coding tools and agents in your daily workflow'))
    assert.ok(!has('Integrate LLMs (OpenAI API, Gemini, Claude) into backend workflows'), 'building AI, not using it')
    assert.ok(!has('AI-assisted operational scenarios for robots'))
    assert.ok(!has('AI-powered tools to support better communication'))
    assert.ok(!has('We use Claude Code daily', { ...profile, aiTools: false }), 'off unless chosen')
    // Not a tech rule: stays outside the tech bonus cap
    const capped = scoreJob('Senior React Developer', 'React. Claude Code', buildRules(profile), { techBonusCap: 5 })
    assert.ok(capped.reasons.some((r) => r.label === 'AI-інструменти' && r.weight === 10))
    assert.ok(capped.reasons.some((r) => r.label === 'Понад ліміт за технології (5)' && r.weight === -10))
})

test('buildRules: time tracker penalty only when not wanted', () => {
    const profile: Profile = {
        techs: [{ id: 'react', weight: 15 }],
        unwanted: [],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: false,
        staff: false,
        aiTools: false,
        noTimeTracker: true,
        languages: [],
        formats: { remote: true, hybrid: false, office: false, relocation: false },
        city: '',
        employment: 'full',
        companyType: 'any',
        fullstackAllowed: null,
    }
    const reason = (desc: string, p = profile) =>
        scoreJob('Senior React Developer', desc, buildRules(p)).reasons.find((r) => r.label === 'Тайм-трекер')
    assert.equal(reason('Облік часу: на вимогу клієнта використовується тайм-трекер')?.weight, -20)
    assert.ok(reason('Працюємо з трекером робочого часу'))
    assert.ok(reason('Используется трекер времени'))
    assert.ok(reason('We use Hubstaff for reporting'))
    assert.ok(reason('You will log hours in a time-tracking tool'))
    assert.ok(reason('Time Doctor is installed on the laptop'))
    assert.ok(!reason('Jira as a bug tracker, issue tracking in Linear'))
    assert.ok(!reason('Analytics, tracking pixels'))
    assert.ok(!reason('Облік часу в Jira'))
    assert.ok(!reason('We use Hubstaff', { ...profile, noTimeTracker: false }), 'off unless chosen')
})

test('office means an office: not "Officer", back-office or home office; old saved patterns get fixed', () => {
    const base: Profile = {
        techs: [],
        unwanted: [],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: false,
        staff: false,
        aiTools: false,
        noTimeTracker: false,
        languages: [],
        formats: { remote: true, hybrid: true, office: true, relocation: false },
        city: 'Одеса',
        employment: 'full',
        companyType: 'any',
        fullstackAllowed: null,
    }
    const rules = buildRules(base)
    const office = (desc: string) =>
        scoreJob('Engineer', `${desc}. Одеса`, rules).reasons.some((r) => r.label === 'Офіс: Одеса')
    assert.ok(
        office('Office in Odesa') && office('Працюємо в офісі') && office('2 days onsite') && office('our offices'),
    )
    assert.ok(!office('You will report to the Chief Operating Officer'))
    assert.ok(!office('official partner, back-office systems, home office setup'))

    // An office or hybrid is a plus only in the user's city: a Kyiv office with remote work is remote, not an office
    const labels = (desc: string) => scoreJob('Front-End Engineer', desc, rules).reasons.map((r) => r.label)
    const kyiv = labels('Київ, віддалено\nСніданки та обіди в офісі. Автономний офіс.')
    assert.ok(
        kyiv.includes('Remote') && !kyiv.includes('Офіс: Одеса') && !kyiv.some((l) => l.startsWith('Офіс/гібрид')),
    )
    assert.ok(!labels('Hybrid, Kyiv').includes('Гібрид: Одеса'))
    assert.ok(labels('Hybrid, Kyiv').includes('Офіс/гібрид не в місті Одеса'))
    assert.ok(labels('Гібрид, Одеса,\nофіс на Дерибасівській').includes('Гібрид: Одеса'))

    // Remote for some days of the week is hybrid, not remote
    for (const desc of [
        '2 days remote per week, Одеса',
        'Remote 2 days a week, office in Одеса',
        '2 дні на тиждень віддалено, офіс в Одесі',
        'Віддалено 2 дні, Одеса',
        '3 days in the office, Одеса',
        'Partially remote, Одеса',
    ]) {
        const got = labels(desc)
        assert.ok(!got.includes('Remote') && got.includes('Гібрид: Одеса'), `${desc}: ${got.join(', ')}`)
    }
    assert.ok(labels('2 days remote, office in Kyiv').includes('Офіс/гібрид не в місті Одеса'), 'no remote option')
    for (const desc of ['Remote', 'Fully remote, 5 days a week', 'Повністю віддалено', 'Remote-first team of 12'])
        assert.ok(labels(desc).includes('Remote'), desc)

    const oldRemote = [
        { pattern: 'remote|віддален|удален|дистанційн', weight: 15, label: 'Remote' },
        {
            pattern: 'office|офіс|офис|hybrid|гібрид|гибрид|on-?site',
            weight: -20,
            label: 'Офіс/гібрид не в місті Одеса',
            unless: 'remote|віддален|удален|дистанційн|одес',
        },
    ]
    const upgradedRemote = upgradeRules(oldRemote)!
    const partTime = scoreJob('Engineer', '2 days remote, office in Kyiv', upgradedRemote).reasons
    assert.deepEqual(
        partTime.map((r) => r.weight),
        [-20],
        'saved rules learn it too: no Remote bonus, and no remote option to cancel the office elsewhere',
    )
    assert.equal(upgradeRules(upgradedRemote), null)

    const old = [
        { pattern: 'office|офіс|офис|on-?site', weight: 5, label: 'Офіс' },
        { pattern: 'office|офіс|офис|hybrid|гібрид|гибрид|on-?site', weight: -20, label: 'Офіс/гібрид не в Одесі' },
        { pattern: 'my own office', weight: 3, label: 'edited by the user' },
    ]
    const upgraded = upgradeRules(old)!
    const noCity = buildRules({ ...base, city: '' })
    assert.deepEqual(
        upgraded.map((r) => r.pattern),
        [noCity.find((r) => r.label === 'Офіс')!.pattern, upgraded[1].pattern, 'my own office'],
    )
    // With a «Місто» rule saved, the old office and hybrid bonuses are tied to that city
    const withCity = upgradeRules([
        ...old,
        ...noCity.filter((r) => r.label === 'Гібрид'),
        rules.find((r) => r.label === 'Місто: Одеса')!,
    ])!
    assert.deepEqual(
        withCity
            .filter((r) => r.label.startsWith('Офіс:') || r.label.startsWith('Гібрид'))
            .map((r) => [r.label, r.pattern]),
        ['Офіс: Одеса', 'Гібрид: Одеса'].map((l) => [l, rules.find((r) => r.label === l)!.pattern]),
    )
    assert.equal(upgradeRules(rules), null, 'rules made now need nothing')
    assert.ok(
        !scoreJob('Engineer', 'Chief Operating Officer, hybrid', upgraded).reasons.some((r) => r.label === 'Офіс'),
    )
    assert.equal(upgradeRules(upgraded), null, 'nothing left to fix')

    // Rules saved when «Одеса» matched only Cyrillic texts get the Latin spelling in every rule that names the city
    const cyrillicOnly = rules.map((r) => ({
        ...r,
        pattern: r.pattern.split('одес|odes').join('одес'),
        ...(r.unless && { unless: r.unless.split('одес|odes').join('одес') }),
    }))
    const respelled = upgradeRules(cyrillicOnly)!
    assert.deepEqual(
        respelled.map((r) => [r.pattern, r.unless]),
        rules.map((r) => [r.pattern, r.unless]),
    )
    assert.ok(
        scoreJob('Engineer', 'Office in Odesa', respelled).reasons.some((r) => r.label === 'Офіс: Одеса'),
        'an English job in Odesa now counts',
    )
})

test('part-time: penalized for full-time seekers unless it can grow into full-time, a bonus for those who want it', () => {
    const profile: Profile = {
        techs: [{ id: 'react', weight: 15 }],
        unwanted: [],
        direction: 'frontend',
        level: 'senior',
        teamLead: false,
        techLead: false,
        staff: false,
        aiTools: false,
        noTimeTracker: false,
        languages: [],
        formats: { remote: true, hybrid: false, office: false, relocation: false },
        city: '',
        employment: 'full',
        companyType: 'any',
        fullstackAllowed: null,
    }
    const weight = (desc: string, p = profile) =>
        scoreJob('Senior React Developer', desc, buildRules(p)).reasons.find((r) => r.label === 'Part-time')?.weight
    for (const desc of [
        'Part-time contract, React',
        'A part time role',
        'about 20-30 hours per week',
        'up to 20 hours a week',
        'Часткова зайнятість, віддалено',
        'неповний робочий день',
        '20 годин на тиждень',
        'We are hiring a part-time developer',
    ])
        assert.equal(weight(desc), -20, desc)
    for (const desc of [
        'Full-time, 40 hours per week',
        'React, remote',
        '30-40 hours per week',
        // The Modus Soft job on DOU: the colleagues are part-time, the role isn't
        'collaborate with part-time UX, DevOps, QA',
        'You will work with  part-time designers',
    ])
        assert.equal(weight(desc), undefined, desc)
    // The Empat job on DOU: part-time to start, full-time later
    assert.equal(
        weight('part-time consultant, 20-30 hours per week, with the option to grow from part-time to full-time'),
        undefined,
    )
    assert.equal(weight('Part-time / full-time'), undefined)
    // A rule saved before that learns it on update
    const saved = buildRules(profile).map((r) =>
        r.labelKey?.id === 'partTime'
            ? {
                  ...r,
                  pattern:
                      'part[- ]?time|half[- ]time|\\b(1\\d|2\\d|3[0-5])(\\s*(-|–|—|to|до)\\s*(1\\d|2\\d|3[0-5]))?\\s*(hours?|hrs|h|годин[а-яіїєґ]*|часов)\\s*(a|per|/|на|в)\\s*(week|wk|тиждень|неделю)|частков[а-яіїєґ]* зайнят|частичн[а-я]* занят|неповн[а-яіїєґ]* (зайнят|робоч)|неполн[а-я]* (занят|рабоч)',
              }
            : r,
    )
    const upgradedPartTime = upgradeRules(saved)!
    assert.ok(upgradedPartTime, 'the old pattern is upgraded')
    const partTimeReason = (desc: string) =>
        scoreJob('Senior React Developer', desc, upgradedPartTime).reasons.find((r) => r.label === 'Part-time')
    assert.equal(partTimeReason('collaborate with part-time UX, DevOps, QA'), undefined)
    assert.equal(partTimeReason('Part-time contract')?.weight, -20)
    assert.equal(weight('Part-time contract', { ...profile, employment: 'part' }), 10)
    assert.equal(weight('Part-time contract', { ...profile, employment: 'any' }), undefined)
    // Either way the choice is a rule on the Filters tab
    assert.ok(
        buildRules({ ...profile, employment: 'any' }).some((r) => r.labelKey?.id === 'partTime' && r.weight === 0),
    )
})
