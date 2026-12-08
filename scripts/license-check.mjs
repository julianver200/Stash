// Fails on any production dependency whose license is outside the GPL-3.0-compatible
// allow-list in docs/rules/rules.md (Commands). A compound SPDX expression passes when it can be
// satisfied from the allow-list: every term of an AND, at least one term of an OR.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ALLOWED = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'OFL-1.1',
  '0BSD',
])

/**
 * True when the SPDX expression can be satisfied using only allowed licenses. Supports AND, OR
 * (OR binds looser than AND), parentheses, and the "+" suffix; a WITH exception or anything that
 * does not parse is rejected, so an unknown shape fails closed.
 */
export function spdxAllowed(expression, allowed = ALLOWED) {
  const tokens = String(expression).match(/\(|\)|[^\s()]+/g) ?? []
  let i = 0
  const fail = () => {
    throw new Error(`unparsable SPDX expression: ${expression}`)
  }
  const atom = () => {
    const t = tokens[i++]
    if (t === undefined || t === ')') fail()
    if (t === '(') {
      const v = or()
      if (tokens[i++] !== ')') fail()
      return v
    }
    if (/^(AND|OR|WITH)$/i.test(t)) fail()
    return allowed.has(t.replace(/\+$/, ''))
  }
  const and = () => {
    let v = atom()
    while (/^AND$/i.test(tokens[i] ?? '')) {
      i++
      v = atom() && v
    }
    return v
  }
  const or = () => {
    let v = and()
    while (/^OR$/i.test(tokens[i] ?? '')) {
      i++
      v = and() || v
    }
    return v
  }
  try {
    const v = or()
    return i === tokens.length && v
  } catch {
    return false
  }
}

export function checkLicenses(byLicense) {
  const bad = []
  let count = 0
  for (const [license, pkgs] of Object.entries(byLicense)) {
    for (const pkg of pkgs) {
      count++
      if (!spdxAllowed(license)) bad.push(`${pkg.name}@${pkg.versions.join(',')}: ${license}`)
    }
  }
  return { bad, count }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const raw = execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], { encoding: 'utf8' })
  const { bad, count } = checkLicenses(JSON.parse(raw))
  if (bad.length) {
    console.error(`License check failed (${bad.length}):\n  ${bad.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`License check passed: ${count} production packages, all allow-listed.`)
}
