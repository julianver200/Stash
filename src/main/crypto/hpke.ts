// RFC 9180 HPKE, base mode, DHKEM(X25519, HKDF-SHA256) + HKDF-SHA256, built on node:crypto only
// (ADR 0002). Stash uses AEAD 0x0002 (AES-256-GCM); AES-128-GCM exists only to run the A.1.1 vectors.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
} from 'node:crypto'
import { CryptoError } from './errors'
import { decodeRecoveryCode } from './recovery-code'
import { pae } from './pae'

type Aead = 'aes-128-gcm' | 'aes-256-gcm'

const KEM_ID = 0x0020
const KDF_ID = 0x0001
const AEAD = { 'aes-128-gcm': { id: 0x0001, nk: 16 }, 'aes-256-gcm': { id: 0x0002, nk: 32 } }
const NN = 12
const NH = 32
const NSECRET = 32
const MODE_BASE = 0x00

const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex')
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex')

const i2osp = (n: number, len: number) => {
  const b = Buffer.alloc(len)
  b.writeUIntBE(n, 0, len)
  return b
}
const ascii = (s: string) => Buffer.from(s, 'ascii')
const EMPTY = Buffer.alloc(0)

function extract(salt: Buffer, ikm: Buffer): Buffer {
  return createHmac('sha256', salt.length ? salt : Buffer.alloc(NH))
    .update(ikm)
    .digest()
}

/** HKDF-Expand into Buffer.alloc memory; every intermediate HMAC block is zeroed. */
function expand(prk: Buffer, info: Buffer, len: number): Buffer {
  const out = Buffer.alloc(len)
  let t = Buffer.alloc(0)
  for (let i = 1, off = 0; off < len; i++) {
    const next = createHmac('sha256', prk)
      .update(t)
      .update(info)
      .update(Buffer.from([i]))
      .digest()
    t.fill(0)
    t = next
    off += t.copy(out, off)
  }
  t.fill(0)
  return out
}

function labeled(suiteId: Buffer) {
  return {
    extract: (salt: Buffer, label: string, ikm: Buffer) =>
      extract(salt, Buffer.concat([ascii('HPKE-v1'), suiteId, ascii(label), ikm])),
    expand: (prk: Buffer, label: string, info: Buffer, len: number) =>
      expand(
        prk,
        Buffer.concat([i2osp(len, 2), ascii('HPKE-v1'), suiteId, ascii(label), info]),
        len,
      ),
  }
}

const kem = labeled(Buffer.concat([ascii('KEM'), i2osp(KEM_ID, 2)]))

function privateKey(sk: Buffer) {
  const der = Buffer.alloc(PKCS8_X25519.length + 32)
  PKCS8_X25519.copy(der)
  sk.copy(der, PKCS8_X25519.length)
  try {
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  } finally {
    der.fill(0)
  }
}
const publicKey = (pk: Buffer) =>
  createPublicKey({ key: Buffer.concat([SPKI_X25519, pk]), format: 'der', type: 'spki' })
const rawPublic = (sk: Buffer) =>
  (createPublicKey(privateKey(sk)).export({ format: 'der', type: 'spki' }) as Buffer).subarray(
    SPKI_X25519.length,
  )

function dh(sk: Buffer, pk: Buffer): Buffer {
  const out = diffieHellman({ privateKey: privateKey(sk), publicKey: publicKey(pk) })
  if (out.every((b) => b === 0)) throw new CryptoError('WRONG_RECOVERY_CODE')
  return out
}

function deriveKeyPair(ikm: Buffer): { sk: Buffer; pk: Buffer } {
  const prk = kem.extract(EMPTY, 'dkp_prk', ikm)
  const sk = kem.expand(prk, 'sk', EMPTY, 32)
  prk.fill(0)
  return { sk, pk: rawPublic(sk) }
}

function extractAndExpand(dhOut: Buffer, kemContext: Buffer): Buffer {
  const prk = kem.extract(EMPTY, 'eae_prk', dhOut)
  dhOut.fill(0)
  try {
    return kem.expand(prk, 'shared_secret', kemContext, NSECRET)
  } finally {
    prk.fill(0)
  }
}

function encap(pkR: Buffer, ikmE?: Buffer) {
  let skE: Buffer
  if (ikmE) skE = deriveKeyPair(ikmE).sk
  else {
    const { privateKey: k } = generateKeyPairSync('x25519')
    const der = k.export({ format: 'der', type: 'pkcs8' }) as Buffer
    skE = Buffer.alloc(32)
    der.copy(skE, 0, PKCS8_X25519.length)
    der.fill(0)
  }
  const enc = rawPublic(skE)
  const sharedSecret = extractAndExpand(dh(skE, pkR), Buffer.concat([enc, pkR]))
  skE.fill(0)
  return { enc, sharedSecret }
}

function decap(enc: Buffer, skR: Buffer): Buffer {
  return extractAndExpand(dh(skR, enc), Buffer.concat([enc, rawPublic(skR)]))
}

function suite(aead: Aead) {
  const { id, nk } = AEAD[aead]
  const ks = labeled(
    Buffer.concat([ascii('HPKE'), i2osp(KEM_ID, 2), i2osp(KDF_ID, 2), i2osp(id, 2)]),
  )

  function keySchedule(sharedSecret: Buffer, info: Buffer) {
    const pskIdHash = ks.extract(EMPTY, 'psk_id_hash', EMPTY)
    const infoHash = ks.extract(EMPTY, 'info_hash', info)
    const context = Buffer.concat([Buffer.from([MODE_BASE]), pskIdHash, infoHash])
    const secret = ks.extract(sharedSecret, 'secret', EMPTY)
    return {
      context,
      secret,
      key: ks.expand(secret, 'key', context, nk),
      baseNonce: ks.expand(secret, 'base_nonce', context, NN),
    }
  }

  // Single-shot: sequence number 0, so the nonce is base_nonce.
  function sealBase(pkR: Buffer, info: Buffer, aad: Buffer, pt: Buffer, ikmE?: Buffer) {
    const { enc, sharedSecret } = encap(pkR, ikmE)
    const { key, baseNonce, secret } = keySchedule(sharedSecret, info)
    sharedSecret.fill(0)
    secret.fill(0)
    try {
      const c = createCipheriv(aead, key, baseNonce, { authTagLength: 16 })
      c.setAAD(aad)
      return { enc, ct: Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]) }
    } finally {
      key.fill(0)
    }
  }

  function openBase(skR: Buffer, enc: Buffer, info: Buffer, aad: Buffer, ct: Buffer): Buffer {
    if (enc.length !== 32 || ct.length < 16) throw new CryptoError('WRONG_RECOVERY_CODE')
    const shared = decap(enc, skR)
    const { key, baseNonce, secret } = keySchedule(shared, info)
    shared.fill(0)
    secret.fill(0)
    const body = ct.subarray(0, ct.length - 16)
    const out = Buffer.alloc(body.length)
    let u: Buffer | null = null
    try {
      const d = createDecipheriv(aead, key, baseNonce, { authTagLength: 16 })
      d.setAAD(aad)
      d.setAuthTag(ct.subarray(ct.length - 16))
      u = d.update(body)
      u.copy(out)
      d.final()
      return out
    } catch {
      out.fill(0)
      throw new CryptoError('WRONG_RECOVERY_CODE')
    } finally {
      u?.fill(0)
      key.fill(0)
    }
  }

  return { deriveKeyPair, encap, decap, keySchedule, sealBase, openBase }
}

/** Exposed for the RFC 9180 vector tests only. */
export const hpkeInternals = suite

const stash = suite('aes-256-gcm')

export const hpkeDeriveKeyPair = deriveKeyPair
export const hpkeSealBase = (pkR: Buffer, info: Buffer, aad: Buffer, pt: Buffer) =>
  stash.sealBase(pkR, info, aad, pt)
export const hpkeOpenBase = stash.openBase

const RECOVERY_INFO = ascii('stash/v1/recovery')
const recoveryAad = (H: Buffer) => pae('stash/v1/recovery', H)

/** SealBase(pkR, info "stash/v1/recovery", aad PAE("stash/v1/recovery", H), DEK). */
export function sealDekToRecovery(pkR: Buffer, H: Buffer, dek: Buffer) {
  return hpkeSealBase(pkR, RECOVERY_INFO, recoveryAad(H), dek)
}

/**
 * Checksum first (RECOVERY_TYPO before any crypto), then DeriveKeyPair and OpenBase.
 * The caller must verify header_mac before using the DEK (ADR 0003 section 4).
 */
export function openDekWithRecovery(code: string, H: Buffer, enc: Buffer, ct: Buffer): Buffer {
  const ikm = decodeRecoveryCode(code)
  const { sk } = deriveKeyPair(ikm)
  ikm.fill(0)
  try {
    const pt = hpkeOpenBase(sk, enc, RECOVERY_INFO, recoveryAad(H), ct)
    if (pt.length !== 32) {
      pt.fill(0)
      throw new CryptoError('WRONG_RECOVERY_CODE')
    }
    return pt
  } finally {
    sk.fill(0)
  }
}
