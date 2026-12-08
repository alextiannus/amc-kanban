import { createHmac, randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'

const audience = 'amc:postfast-connect'

export function isPostFastConnectPlatform(value: unknown): value is 'INSTAGRAM' | 'TIKTOK' {
  return value === 'INSTAGRAM' || value === 'TIKTOK'
}

function signingKey(apiKey: string) {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET is required')
  return createHmac('sha256', secret).update(audience + '\0' + apiKey).digest()
}

export async function createPostFastConnectReturn(userId: string, brandId: string, platform: 'INSTAGRAM' | 'TIKTOK', apiKey: string) {
  const externalId = randomUUID()
  const state = await new SignJWT({ brandId, platform, externalId })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(audience)
    .setSubject(userId)
    .setExpirationTime('1d')
    .sign(signingKey(apiKey))

  const origin = new URL(process.env.MM_PUBLIC_URL || process.env.NEXT_PUBLIC_MM_HOST || (
    process.env.NODE_ENV === 'production' ? 'https://amc-mm.immedi.ai' : 'http://localhost:3001'
  ))
  const localDevelopment = process.env.NODE_ENV !== 'production' && origin.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if (origin.username || origin.password || (origin.protocol !== 'https:' && !localDevelopment)) {
    throw new Error('Invalid MM callback origin')
  }
  const redirect = new URL('/dashboard', origin)
  redirect.search = new URLSearchParams({ brandId, sub: 'brand_story', postfastState: state }).toString()
  return { externalId, redirectUrl: redirect.toString() }
}

export async function verifyPostFastConnectReturn(
  state: string,
  userId: string,
  brandId: string,
  platform: string,
  externalId: string,
  apiKey: string,
) {
  try {
    const { payload } = await jwtVerify(state, signingKey(apiKey), {
      algorithms: ['HS256'],
      audience,
      subject: userId,
      requiredClaims: ['exp'],
    })
    return payload.brandId === brandId && payload.platform === platform && payload.externalId === externalId
  } catch {
    return false
  }
}
