/**
 * Utilidades compartidas para normalizar, filtrar y ordenar resultados
 * de búsqueda de estudios por relevancia (exacto -> prefijo -> palabra -> subcadena -> alias/combo).
 */

export function normalizeStudySearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s/]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function getStudySearchRank(study, qNorm, qTokens) {
  const nameNorm = normalizeStudySearchText(study?.nombre)
  const codeNorm = normalizeStudySearchText(study?.codigo_practica || study?.codigo)
  const nameWords = nameNorm ? nameNorm.split(' ') : []
  const matchPos = qNorm && nameNorm.includes(qNorm) ? nameNorm.indexOf(qNorm) : 9999

  let tier = 7
  if (nameNorm === qNorm || (codeNorm && codeNorm === qNorm)) {
    tier = 0
  } else if (nameNorm.startsWith(`${qNorm} `) || nameNorm.startsWith(`${qNorm}/`)) {
    tier = 1
  } else if (nameNorm.startsWith(qNorm) || (codeNorm && codeNorm.startsWith(qNorm))) {
    tier = 2
  } else if (nameWords.some((w) => w === qNorm)) {
    tier = 3
  } else if (nameWords.some((w) => w.startsWith(qNorm))) {
    tier = 4
  } else if (nameNorm.includes(qNorm) || (codeNorm && codeNorm.includes(qNorm))) {
    tier = 5
  } else if (qTokens.length > 1 && qTokens.every((t) => nameNorm.includes(t))) {
    tier = 6
  }

  return {
    tier,
    matchPos,
    length: nameNorm.length,
    nameNorm
  }
}

export function rankStudiesByQuery(studies, query) {
  if (!Array.isArray(studies)) return []
  const qNorm = normalizeStudySearchText(query)
  if (!qNorm) return studies
  const qTokens = qNorm.split(' ').filter(Boolean)

  return [...studies].sort((a, b) => {
    const rankA = getStudySearchRank(a, qNorm, qTokens)
    const rankB = getStudySearchRank(b, qNorm, qTokens)
    if (rankA.tier !== rankB.tier) return rankA.tier - rankB.tier
    if (rankA.matchPos !== rankB.matchPos) return rankA.matchPos - rankB.matchPos
    if (rankA.length !== rankB.length) return rankA.length - rankB.length
    return rankA.nameNorm.localeCompare(rankB.nameNorm, 'es')
  })
}

export function filterAndRankStudies(studies, query) {
  if (!Array.isArray(studies)) return []
  const qNorm = normalizeStudySearchText(query)
  if (!qNorm) return studies
  const qTokens = qNorm.split(' ').filter(Boolean)

  const filtered = studies.filter((study) => {
    const nameNorm = normalizeStudySearchText(study?.nombre)
    const codeNorm = normalizeStudySearchText(study?.codigo_practica || study?.codigo)
    return (
      nameNorm.includes(qNorm) ||
      (codeNorm && codeNorm.includes(qNorm)) ||
      (qTokens.length > 1 && qTokens.every((t) => nameNorm.includes(t)))
    )
  })

  return rankStudiesByQuery(filtered, qNorm)
}
