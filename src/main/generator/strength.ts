// Offline password strength estimator (PRD AC-56, AC-57).
import { ZxcvbnFactory, type Score } from '@zxcvbn-ts/core'
import { adjacencyGraphs, dictionary as commonDictionary } from '@zxcvbn-ts/language-common'
import { dictionary as enDictionary, translations } from '@zxcvbn-ts/language-en'

export type StrengthLevel = 'weak' | 'fair' | 'strong'

let estimator: ZxcvbnFactory | null = null

function getEstimator(): ZxcvbnFactory {
  if (!estimator) {
    estimator = new ZxcvbnFactory({
      translations,
      graphs: adjacencyGraphs,
      dictionary: {
        ...commonDictionary,
        ...enDictionary,
      },
    })
  }
  return estimator
}

function mapScore(score: Score): StrengthLevel {
  if (score <= 1) return 'weak'
  if (score === 2) return 'fair'
  return 'strong'
}

export function ratePassword(password: string): StrengthLevel | null {
  if (password.length === 0) return null
  const { score } = getEstimator().check(password)
  return mapScore(score)
}
